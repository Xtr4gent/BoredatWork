import fs from "node:fs";
import path from "node:path";

import { Pool, PoolClient } from "pg";
import type { BracketRecord, StoreShape } from "@/lib/workquiz/types";
import { upgradeLegacyReleases } from "@/lib/workquiz/voter";
import { nanoid } from "nanoid";

const dataDirectory = path.join(process.cwd(), "data");
const dataFile = path.join(dataDirectory, "workquiz.json");

declare global {
  var __workquizWakeClock: (() => void) | undefined;
  var __workquizPgPool: Pool | undefined;
  var __workquizPgEnsured: Promise<void> | undefined;
}

function initialStore(): StoreShape {
  return {
    brackets: [],
  };
}

function hasPostgresStore() {
  return Boolean(process.env.DATABASE_URL);
}

function ensureStorageConfigured() {
  const allowFileStore = process.env.WORKQUIZ_ALLOW_FILE_STORE === "true";
  if (process.env.NODE_ENV === "production" && !hasPostgresStore() && !allowFileStore) {
    throw new Error(
      "DATABASE_URL is required in production. Refusing to use ephemeral file storage for WorkQuiz data.",
    );
  }
}

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for Postgres storage.");
  }

  globalThis.__workquizPgPool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 10000,
  });

  return globalThis.__workquizPgPool;
}

function repairStore(store: StoreShape) {
  let changed = false;

  for (const bracket of store.brackets as Array<
    StoreShape["brackets"][number] & { rosterMembers?: Array<{ id: string; name: string }> }
  >) {
    if (!bracket.rosterMembers?.length) {
      bracket.rosterMembers = Array.from({ length: bracket.totalPlayers ?? 0 }, (_, index) => ({
        id: `legacy-roster-${index + 1}-${nanoid(6)}`,
        name: `Player ${index + 1}`,
      }));
      changed = true;
    }

    if (upgradeLegacyReleases(bracket)) {
      changed = true;
    }
  }

  return { store, changed };
}

function ensureFileStore() {
  ensureStorageConfigured();

  if (!fs.existsSync(dataDirectory)) {
    fs.mkdirSync(dataDirectory, { recursive: true });
  }

  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, JSON.stringify(initialStore(), null, 2), "utf8");
  }
}

export type Scope =
  | { publicToken: string }
  | { id: string }
  | { admin: string; hash: string }
  | { due: Date }
  | "current"
  | "metadata"
  | "all";

function selection(scope: Scope): [string, unknown[]] {
  if (scope === "all") return ["TRUE", []];
  if (scope === "metadata") return ["FALSE", []];
  if (scope === "current") return ["on_voting", []];
  if ("id" in scope) return ["id = $1", [scope.id]];
  if ("publicToken" in scope) return ["public_token = $1", [scope.publicToken]];
  if ("due" in scope) return ["next_at <= $1", [scope.due]];
  return ["id = $1 OR data->>'adminTokenHash' = $2", [scope.admin, scope.hash]];
}

export function nextTransition(game: BracketRecord) {
  if (game.kind === "test" || game.status !== "live") return null;
  const round = game.rounds.find((r) => r.status !== "closed");
  if (round?.status === "upcoming") return round.startsAt;
  if (round?.status === "live") return round.endsAt;
  return null;
}

function summary(game: BracketRecord) {
  const final = game.rounds.at(-1);
  const winner = final?.status === "closed" && final.matchups[0]?.winnerEntrantId;
  const stats = winner
    ? game.rounds.flatMap((round) =>
        round.matchups.flatMap((m) => {
          if (!m.entrantAId || !m.entrantBId || !m.winnerEntrantId) return [];
          const a = game.entrants.find((e) => e.id === m.winnerEntrantId);
          const b = game.entrants.find(
            (e) => e.id === (m.winnerEntrantId === m.entrantAId ? m.entrantBId : m.entrantAId),
          );
          if (!a || !b) return [];
          const ballots = m.tiedVotes ? [...m.tiedVotes, ...m.votes] : m.votes;
          const votes = ballots.filter((v) => v.entrantId === a.id).length;
          return [
            {
              name: a.name,
              opponent: b.name,
              margin: Math.abs(2 * votes - ballots.length),
              votes: ballots.length,
              gap: a.seed - b.seed,
            },
          ];
        }),
      )
    : [];
  return {
    id: game.id,
    title: game.title,
    next: nextTransition(game),
    label: game.rounds.find((r) => r.status !== "closed")?.label,
    closest: stats.filter((m) => m.votes).sort((a, b) => a.margin - b.margin)[0] ?? null,
    upset: stats.filter((m) => m.gap > 0 && m.votes).sort((a, b) => b.gap - a.gap)[0] ?? null,
    votes: stats.reduce((n, m) => n + m.votes, 0),
    phase: game.rounds.find((r) => r.status !== "closed")?.status ?? "closed",
    live: game.rounds.some((r) => r.status === "live"),
    winnerName: winner ? game.entrants.find((e) => e.id === winner)?.name : null,
    tournamentDate: game.rounds[0]?.startsAt ?? game.publishedAt,
    entrantNames: winner ? game.entrants.map((e) => e.name) : [],
  };
}

export type PublicSummary = ReturnType<typeof summary>;

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function onVoting(game: BracketRecord) {
  return Boolean(game.isCurrentPublic && game.kind !== "test" && game.status !== "disabled");
}

async function saveGame(client: PoolClient, game: BracketRecord, insert: boolean) {
  const values = [
    game.id,
    game.publicToken,
    onVoting(game),
    nextTransition(game),
    game.kind === "test" ? null : summary(game),
    game,
  ];
  // An insert must fail on any collision, never overwrite another game.
  await client.query(
    insert
      ? "INSERT INTO workquiz_games(id,public_token,on_voting,next_at,summary,data) VALUES ($1,$2,$3,$4,$5,$6)"
      : "UPDATE workquiz_games SET public_token=$2,on_voting=$3,next_at=$4,summary=$5,data=$6 WHERE id=$1",
    values,
  );
}

// The original row remains a complete pre-upgrade backup. A single transaction
// publishes the new layout only after checking every imported record.
async function initialize() {
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(391310, 2)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS workquiz_store (
        id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS workquiz_meta (
        id text PRIMARY KEY, data jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workquiz_games (
        id text PRIMARY KEY, position bigserial UNIQUE, public_token text UNIQUE NOT NULL,
        on_voting boolean NOT NULL, next_at timestamptz, summary jsonb, data jsonb NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS workquiz_current ON workquiz_games(on_voting) WHERE on_voting;
      CREATE INDEX IF NOT EXISTS workquiz_due ON workquiz_games(next_at) WHERE next_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS workquiz_admin ON workquiz_games((data->>'adminTokenHash'));
      CREATE TABLE IF NOT EXISTS workquiz_copies (
        seq bigserial PRIMARY KEY, game text NOT NULL, label text NOT NULL, saved timestamptz DEFAULT now(), data jsonb NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workquiz_copies_recent ON workquiz_copies(game,seq DESC);
      CREATE TABLE IF NOT EXISTS workquiz_photo_usage (day date PRIMARY KEY, used integer NOT NULL);
    `);
    if ((await client.query("SELECT 1 FROM workquiz_meta WHERE id='default'")).rowCount) {
      // Upgrade public cards once, without changing tournament data.
      const missing = await client.query(
        "SELECT data FROM workquiz_games WHERE summary IS NOT NULL AND NOT summary ? 'phase' ORDER BY position FOR UPDATE",
      );
      for (const { data } of missing.rows)
        await client.query("UPDATE workquiz_games SET summary=$1 WHERE id=$2", [summary(data), data.id]);
      return;
    }
    await client.query("INSERT INTO workquiz_store(id,data) VALUES ('default',$1) ON CONFLICT DO NOTHING", [
      initialStore(),
    ]);
    const { rows } = await client.query("SELECT data FROM workquiz_store WHERE id='default' FOR UPDATE");
    const { brackets, ...metadata } = rows[0].data as StoreShape;
    for (const game of brackets) await saveGame(client, game, true);
    await client.query("INSERT INTO workquiz_meta(id,data) VALUES ('default',$1)", [metadata]);
    const check = await client.query(`
      SELECT data = (SELECT data FROM workquiz_meta WHERE id='default') ||
        jsonb_build_object('brackets', COALESCE((SELECT jsonb_agg(data ORDER BY position) FROM workquiz_games),'[]'::jsonb)) AS ok
      FROM workquiz_store WHERE id='default'`);
    if (!check.rows[0]?.ok) throw new Error("Tournament migration did not round-trip");
    // Reject late writes from a draining legacy container instead of losing them.
    await client.query(`
      CREATE OR REPLACE FUNCTION workquiz_legacy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'WorkQuiz migrated. Use the current application.'; END $$;
      CREATE TRIGGER workquiz_readonly BEFORE UPDATE ON workquiz_store
      FOR EACH ROW WHEN (OLD.id = 'default') EXECUTE FUNCTION workquiz_legacy_guard();
    `);
  });
}

export async function ensureStore() {
  ensureStorageConfigured();
  if (!hasPostgresStore()) return ensureFileStore();
  globalThis.__workquizPgEnsured ??= initialize().catch((error) => {
    globalThis.__workquizPgEnsured = undefined;
    throw error;
  });
  await globalThis.__workquizPgEnsured;
}

async function load(client: Pool | PoolClient, scope: Scope, lock: boolean): Promise<StoreShape> {
  const [where, args] = selection(scope);
  const suffix = lock ? " FOR UPDATE" : "";
  const full = scope === "all" || scope === "metadata";
  const meta = full
    ? (await client.query("SELECT data FROM workquiz_meta WHERE id='default'" + suffix)).rows[0].data
    : {};
  if (scope === "metadata") return { ...meta, brackets: [] };
  const games = await client.query(`SELECT data FROM workquiz_games WHERE ${where} ORDER BY position${suffix}`, args);
  return { ...meta, brackets: games.rows.map((row) => row.data) };
}

export async function readStore(scope: Scope = "all"): Promise<StoreShape> {
  await ensureStore();
  const current = hasPostgresStore()
    ? scope === "all"
      ? await transaction(async (client) => {
          await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
          return load(client, scope, false);
        })
      : await load(getPool(), scope, false)
    : (JSON.parse(fs.readFileSync(dataFile, "utf8")) as StoreShape);
  if (repairStore(current).changed) return updateStore((locked) => locked, scope);
  return current;
}

export async function writeStore(store: StoreShape) {
  await updateStore(() => store);
}

type Mutation = (store: StoreShape) => StoreShape | Promise<StoreShape>;
let fileQueue = Promise.resolve();

function phase(game: BracketRecord) {
  return [game.status, game.isCurrentPublic, game.rounds[0]?.id, game.rounds.map((r) => r.status).join()].join("/");
}
async function checkpoint(client: PoolClient, game: BracketRecord, label: string) {
  await client.query("INSERT INTO workquiz_copies(game,label,data) VALUES ($1,$2,$3)", [game.id, label, game]);
  await client.query(
    "DELETE FROM workquiz_copies WHERE seq IN (SELECT seq FROM workquiz_copies WHERE game=$1 ORDER BY seq DESC OFFSET 5)",
    [game.id],
  );
}
export async function operatingInfo() {
  await ensureStore();
  if (!hasPostgresStore()) return { copies: [], used: 0, bytes: 0 };
  const copies = await getPool().query<{ seq: string; label: string; title: string; saved: string }>(
    "SELECT seq::text,label,data->>'title' AS title,saved FROM workquiz_copies ORDER BY workquiz_copies.seq DESC LIMIT 50",
  );
  const { rows } = await getPool().query(
    "SELECT (SELECT used FROM workquiz_photo_usage WHERE day=(now() AT TIME ZONE 'America/Toronto')::date) AS used, pg_total_relation_size('workquiz_games')+pg_total_relation_size('workquiz_copies') AS bytes",
  );
  return {
    copies: copies.rows.map((row) => ({ ...row, saved: new Date(row.saved).toISOString() })),
    used: Number(rows[0].used),
    bytes: Number(rows[0].bytes),
  };
}
export async function recoveryCopy(seq: string): Promise<BracketRecord | undefined> {
  await ensureStore();
  if (!hasPostgresStore() || !/^\d{1,18}$/.test(seq)) return;
  return (await getPool().query("SELECT data FROM workquiz_copies WHERE seq=$1", [seq])).rows[0]?.data;
}
export async function archiveSummaries() {
  await ensureStore();
  if (!hasPostgresStore())
    return (await readStore()).brackets
      .filter((g) => g.kind !== "test")
      .map(summary)
      .filter((g) => g.winnerName);
  const { rows } = await getPool().query(
    "SELECT summary FROM workquiz_games WHERE summary->>'winnerName' IS NOT NULL ORDER BY summary->>'tournamentDate' DESC",
  );
  return rows.map((r) => r.summary as PublicSummary);
}
export async function updateStore(mutator: Mutation, scope: Scope = "all") {
  await ensureStore();
  if (!hasPostgresStore()) {
    const task = fileQueue.then(async () => {
      const raw = fs.readFileSync(dataFile, "utf8");
      const next = await mutator(repairStore(JSON.parse(raw)).store);
      const output = JSON.stringify(next, null, 2);
      if (output !== raw) {
        fs.writeFileSync(dataFile + ".tmp", output);
        fs.renameSync(dataFile + ".tmp", dataFile);
        globalThis.__workquizWakeClock?.();
      }
      return next;
    });
    fileQueue = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  let scheduleChanged = false;
  const result = await transaction(async (client) => {
    const store = await load(client, scope, true);
    const before = new Map(
      store.brackets.map((game) => [
        game.id,
        {
          data: JSON.stringify(game),
          due: nextTransition(game),
          current: onVoting(game),
          stage: phase(game),
        },
      ]),
    );
    const metadata = JSON.stringify({ ...store, brackets: undefined });
    const next = await mutator(repairStore(store).store);
    const { brackets, ...meta } = next;
    if (scope === "all" || scope === "metadata") {
      if (JSON.stringify(meta) !== metadata)
        await client.query("UPDATE workquiz_meta SET data=$1 WHERE id='default'", [meta]);
      if (scope === "all") {
        const ids = new Set(brackets.map((game) => game.id));
        if (ids.size !== brackets.length) throw new Error("Duplicate game id");
        const removed = [...before.keys()].filter((id) => !ids.has(id));
        if (removed.length) {
          await client.query("DELETE FROM workquiz_games WHERE id = ANY($1::text[])", [removed]);
          scheduleChanged = true;
        }
      }
    }
    // Save the previous current row first to release its unique flag. Keep new
    // inserts in backup order, even when the current game is in the middle.
    const priorCurrent = brackets.find((game) => before.get(game.id)?.current);
    const ordered = priorCurrent ? [priorCurrent, ...brackets.filter((game) => game !== priorCurrent)] : brackets;
    for (const game of ordered) {
      const previous = before.get(game.id);
      if (previous?.data === JSON.stringify(game)) continue;
      if (!previous && scope !== "all") throw new Error("Cannot insert in a scoped update");
      const admin = typeof scope === "object" && "admin" in scope;
      if (game.kind !== "test" && previous && (previous.stage !== phase(game) || admin)) {
        const prior: BracketRecord = JSON.parse(previous.data);
        if (admin) await checkpoint(client, prior, "Before admin change");
        if (previous.stage !== phase(game))
          await checkpoint(client, game, game.status === "completed" ? "Final results" : "Tournament update");
      }
      await saveGame(client, game, !previous);
      if (previous?.due !== nextTransition(game)) scheduleChanged = true;
    }
    return next;
  });
  if (scheduleChanged) globalThis.__workquizWakeClock?.();
  return result;
}

export async function nextClockTime() {
  await ensureStore();
  if (!hasPostgresStore()) {
    const times = (await readStore()).brackets
      .map(nextTransition)
      .filter((t) => t !== null)
      .map(Date.parse);
    return times.length ? Math.min(...times) : null;
  }
  const row = (await getPool().query("SELECT min(next_at) AS due FROM workquiz_games")).rows[0];
  return row.due?.getTime() ?? null;
}

export async function publicOverview(includeHistory = true) {
  await ensureStore();
  if (!hasPostgresStore()) {
    const games = (await readStore()).brackets.filter((g) => g.kind !== "test");
    const current = games.find(onVoting);
    return {
      current: current ? summary(current) : null,
      history: includeHistory
        ? games
            .map(summary)
            .filter((g) => g.winnerName)
            .sort((a, b) => Date.parse(b.tournamentDate) - Date.parse(a.tournamentDate))
            .slice(0, 6)
        : [],
    };
  }
  const { rows } = await getPool().query(
    `
    SELECT (SELECT summary FROM workquiz_games WHERE on_voting) AS current,
    CASE WHEN $1 THEN (SELECT jsonb_agg(h.summary) FROM (
      SELECT summary FROM workquiz_games WHERE summary->>'winnerName' IS NOT NULL
      ORDER BY summary->>'tournamentDate' DESC, position LIMIT 6
    ) h) END AS history`,
    [includeHistory],
  );
  return { current: rows[0].current as PublicSummary | null, history: (rows[0].history ?? []) as PublicSummary[] };
}

export async function reservePhotoSearch(limit: number) {
  if (!hasPostgresStore() || !Number.isSafeInteger(limit) || limit < 1) return false;
  await ensureStore();
  const result = await getPool().query(
    `
    INSERT INTO workquiz_photo_usage AS usage(day,used) VALUES ((now() AT TIME ZONE 'America/Toronto')::date,1)
    ON CONFLICT(day) DO UPDATE SET used=usage.used+1 WHERE usage.used < $1 RETURNING used`,
    [limit],
  );
  return result.rowCount === 1;
}
