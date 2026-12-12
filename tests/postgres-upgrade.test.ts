import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";

import { createBracket } from "@/lib/workquiz/bracket";
import { ensureStore, readStore, writeStore } from "@/lib/workquiz/store";

// As with the rest of this suite, use a disposable PostgreSQL database only.
// Keep the migration fixture separate even from the usual test tables.
test("legacy PostgreSQL upgrade rolls back on mismatch, preserves the store and fences old writers",
  { skip: !process.env.DATABASE_URL }, async () => {
    const connectionString = process.env.DATABASE_URL!;
    const schema = "upgrade_" + randomBytes(10).toString("hex");
    const setup = new Pool({ connectionString });
    const scoped = new URL(connectionString);
    scoped.searchParams.set("options", "-c search_path=" + schema);
    const pool = new Pool({ connectionString: scoped.toString() });
    const priorPool = globalThis.__workquizPgPool;
    const priorEnsure = globalThis.__workquizPgEnsured;
    await setup.query(`CREATE SCHEMA ${schema}`);
    try {
      assert.equal((await pool.query("SELECT current_schema()")).rows[0].current_schema, schema);
      globalThis.__workquizPgPool = pool;
      globalThis.__workquizPgEnsured = undefined;
      const { bracket } = await createBracket({
        title: "Fixture", seedingMode: "manual", entrants: ["A", "B"],
        totalPlayers: 2, rosterMembers: ["One", "Two"],
        startsAt: new Date(Date.now() - 60000).toISOString(), roundDurationHours: 2,
      });
      const match = bracket.rounds[0].matchups[0];
      match.votes.push({ id: match.id, entrantId: match.entrantAId!,
        rosterMemberId: bracket.rosterMembers[0].id, createdAt: bracket.rounds[0].startsAt });
      bracket.voterBindings = { browser: bracket.rosterMembers[0].id };
      bracket.isCurrentPublic = true;
      const original = JSON.parse(JSON.stringify({
        brackets: [bracket, { ...bracket, id: "later", publicToken: "second", isCurrentPublic: false }],
        adminSessionsValidAfter: "2026-01-01T00:00:00.000Z",
      }));
      // Return this isolated schema to the legacy layout with a populated row.
      await pool.query(`
        DROP TABLE workquiz_meta, workquiz_games, workquiz_photo_usage;
        DROP TRIGGER workquiz_readonly ON workquiz_store;
      `);
      globalThis.__workquizPgEnsured = undefined;
      // An exact PostgreSQL number outside JS precision must trip the comparison.
      await pool.query(`UPDATE workquiz_store SET data=$1::jsonb || '{"extra":9007199254740993}'::jsonb`, [original]);
      const legacy = async () => (await pool.query("SELECT data::text FROM workquiz_store")).rows[0].data;
      const before = await legacy();
      await assert.rejects(ensureStore(), /did not round-trip/);
      assert.equal(await legacy(), before);
      assert.equal((await pool.query("SELECT to_regclass('workquiz_games') AS games")).rows[0].games, null);
      await pool.query("UPDATE workquiz_store SET data=$1", [original]);
      await ensureStore();
      assert.deepEqual(await readStore(), original);
      await assert.rejects(pool.query("UPDATE workquiz_store SET data='{}'"), /WorkQuiz migrated/);
      assert.deepEqual(JSON.parse(await legacy()), original);
      globalThis.__workquizPgEnsured = undefined;
      assert.deepEqual(await readStore(), original);
      // A v1 import can contain games added after the selected tournament.
      await writeStore({ brackets: [] });
      await writeStore(original);
      assert.deepEqual(await readStore(), original);
    } finally {
      globalThis.__workquizPgPool = priorPool;
      globalThis.__workquizPgEnsured = priorEnsure;
      await pool.end();
      await setup.query(`DROP SCHEMA ${schema} CASCADE`).finally(() => setup.end());
    }
  });
