import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlayerTools } from "@/components/PlayerTools";
import { Archive } from "@/components/Archive";
import { calendar, defaults, standard, officeDay, nextDay, validOffice } from "@/lib/workquiz/office";
import {
  advanceBracket,
  advanceReadyBrackets,
  buildPublicSnapshot,
  castVote,
  createBracket,
  markBracketAsCurrentPublic,
  ballotKey,
  canPredict,
  restartBracket,
  adminScope,
} from "@/lib/workquiz/bracket";
import {
  archiveSummaries,
  operatingInfo,
  recoveryCopy,
  readStore,
  updateStore,
  writeStore,
  nextClockTime,
} from "@/lib/workquiz/store";
import { restorePrivateCopy } from "@/lib/workquiz/recovery";
import { POST as settings } from "@/app/api/admin/office/route";

const base = {
  title: "Office",
  rosterMembers: ["Red", "Blue"],
  entrants: ["Coffee", "Tea"],
  totalPlayers: 2,
  seedingMode: "manual" as const,
};
const future = () => calendar(nextDay(officeDay()), standard, 1)[0];
test("Toronto office hours skip closures and preserve wall time through both DST weekends", () => {
  const rows = calendar("2027-03-12", { ...standard, weekdays: true, holidays: ["2027-03-15"] }, 2);
  assert.equal(rows[0].startsAt, "2027-03-12T11:00:00.000Z");
  assert.equal(rows[1].startsAt, "2027-03-16T10:00:00.000Z");
  assert.equal(
    calendar("2027-11-05", { ...standard, weekdays: true }, 2)[1].endsAt,
    "2027-11-09T01:00:00.000Z",
  );
  assert.throws(() => calendar("2027-03-14", { ...standard, opens: "02:15" }, 1));
  assert(!validOffice({ ...defaults, rules: { ...standard, closes: "04:00" } }));
});
test("queue opens once, preserves old selection until opening and rejects overlaps", async () => {
  await writeStore({ brackets: [] });
  const opts = { ...base, ...future(), queued: true, rules: standard };
  const { bracket } = await createBracket(opts);
  await assert.rejects(createBracket(opts), /overlaps/);
  assert.equal(await nextClockTime(), Date.parse(opts.startsAt));
  await advanceReadyBrackets();
  assert.equal((await readStore()).brackets[0].isCurrentPublic, false);
  await Promise.all([
    advanceReadyBrackets(new Date(opts.startsAt)),
    advanceReadyBrackets(new Date(opts.startsAt)),
  ]);
  const after = (await readStore()).brackets[0];
  assert.equal(after.id, bracket.id);
  assert.equal(after.isCurrentPublic, true);
  assert.equal(after.queued, false);
  assert.equal(after.rounds[0].status, "live");
});
test("a waiting tie blocks takeover and pushes the queued game forward", async () => {
  await writeStore({ brackets: [] });
  const opts = { ...base, ...future(), queued: true, rules: standard };
  const first = await createBracket({
    ...base,
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    roundDurationHours: 2,
  });
  await markBracketAsCurrentPublic(first.adminToken);
  await createBracket(opts);
  await advanceReadyBrackets(new Date(opts.startsAt));
  const [a, b] = (await readStore()).brackets;
  assert.equal(a.rounds[0].status, "tiebreaker");
  assert.equal(a.isCurrentPublic, true);
  assert(b.queued && b.rounds[0].startsAt > opts.startsAt);
});
test("sudden death keeps old votes and rejects a stale click, first new vote decides", async () => {
  await writeStore({ brackets: [] });
  const { bracket } = await createBracket({
    ...base,
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    roundDurationHours: 2,
  });
  const old = ballotKey(bracket.rounds[0], bracket.rounds[0].matchups[0]);
  bracket.rules = { ...standard, ties: "sudden" };
  bracket.voterBindings = { test: bracket.rosterMembers[0].id };
  const r = bracket.rounds[0];
  r.endsAt = new Date(Date.now() - 10 * 60000).toISOString();
  const m = r.matchups[0];
  for (const [i, e] of bracket.entrants.entries())
    m.votes.push({
      id: e.id,
      rosterMemberId: bracket.rosterMembers[i].id,
      entrantId: e.id,
      createdAt: r.startsAt,
    });
  const checkedAt = new Date();
  advanceBracket(bracket, checkedAt);
  assert.equal(Date.parse(r.endsAt), checkedAt.getTime() + 300000);
  assert.equal(r.overtime, true);
  assert.equal(m.tiedVotes?.length, 2);
  assert.equal(m.status, "live");
  const expired = structuredClone(bracket);
  advanceBracket(expired, new Date(r.endsAt));
  assert.equal(expired.rounds[0].status, "tiebreaker");
  await writeStore({ brackets: [bracket] });
  const ballot = {
    browserToken: "test",
    publicToken: bracket.publicToken,
    side: "A" as const,
    matchupSlot: 1,
  };
  await assert.rejects(castVote({ ...ballot, ballot: old }), /changed/);
  const result = await castVote({ ...ballot, ballot: ballotKey(r, m) });
  assert.equal(result.status, "completed");
  assert.equal(result.rounds[0].matchups[0].winnerEntrantId, m.entrantAId);
  assert.equal(buildPublicSnapshot(result).totalVotes, 3);
  const [card] = await archiveSummaries();
  assert.equal(card.votes, 3);
  assert.equal(card.winnerName, "Coffee");
  assert(!("closest" in card || "upset" in card));
});
test("random tiebreaks finish all rounds and never change after settlement", async () => {
  await writeStore({ brackets: [] });
  const { bracket } = await createBracket({
    ...base,
    entrants: ["A", "B", "C", "D"],
    ...future(),
    rules: { ...standard, ties: "random" },
  });
  const end = new Date(bracket.rounds.at(-1)!.endsAt);
  advanceBracket(bracket, end);
  const winner = bracket.rounds.at(-1)!.matchups[0].winnerEntrantId;
  assert(winner);
  assert.equal(bracket.status, "completed");
  advanceBracket(bracket, end);
  assert.equal(bracket.rounds.at(-1)!.matchups[0].winnerEntrantId, winner);
});
test("settings are versioned and private ideas and predictions only reach their player", async () => {
  await writeStore({ brackets: [] });
  const input = { ...defaults, directory: [{ name: "Blue", away: true, group: "Other" }] };
  const request = () =>
    new Request("http://localhost/api/admin/office", { method: "POST", body: JSON.stringify(input) });
  assert.equal((await settings(request())).status, 200);
  assert.equal((await settings(request())).status, 409);
  const { bracket } = await createBracket({ ...base, ...future() });
  assert(bracket.rosterMembers[1].away);
  const id = bracket.rosterMembers[0].id;
  bracket.predictions = { [id]: bracket.entrants[0].id };
  bracket.suggestions = { [id]: "private snack idea" };
  assert.equal(buildPublicSnapshot(bracket, { rosterMemberId: id }).prediction, "Coffee");
  assert(!JSON.stringify(buildPublicSnapshot(bracket)).includes("private snack idea"));
  assert(!buildPublicSnapshot(bracket, { rosterMemberId: bracket.rosterMembers[1].id }).prediction);
});
test(
  "recovery copies are bounded, isolate test restores and keep current votes",
  { skip: !process.env.DATABASE_URL },
  async () => {
    await writeStore({ brackets: [] });
    const { bracket, adminToken } = await createBracket({ ...base, ...future() });
    await markBracketAsCurrentPublic(adminToken);
    for (let i = 0; i < 7; i++)
      await updateStore((store) => {
        store.brackets[0].title = "Iteration " + i;
        return store;
      }, adminScope(adminToken));
    const copies = (await operatingInfo()).copies;
    const forGame = [];
    for (const c of copies) if ((await recoveryCopy(c.seq))?.id === bracket.id) forGame.push(c);
    assert.equal(forGame.length, 5);
    const before = (await readStore()).brackets[0];
    const copy = await recoveryCopy(forGame[0].seq);
    assert(copy);
    assert.match(await restorePrivateCopy(copy), /^\/admin\/t\//);
    const [current, clone] = (await readStore()).brackets;
    assert.deepEqual(current, before);
    assert.equal(clone.kind, "test");
    assert.equal(clone.isCurrentPublic, false);
    assert.notEqual(clone.publicToken, current.publicToken);
  },
);
test("early closure locks predictions and restarting clears them for a new run", async () => {
  await writeStore({ brackets: [] });
  const { bracket } = await createBracket({ ...base, ...future() });
  const id = bracket.rosterMembers[0].id;
  const first = bracket.rounds[0];
  assert(canPredict(bracket, id));
  assert(!canPredict(bracket, id, Date.parse(first.endsAt)));
  for (const status of ["closed", "tiebreaker"] as const) {
    first.status = status;
    assert(!canPredict(bracket, id));
  }
  first.status = "live";
  assert(canPredict(bracket, id));
  first.matchups[0].votes.push({
    id: "vote",
    rosterMemberId: id,
    entrantId: bracket.entrants[0].id,
    createdAt: first.startsAt,
  });
  assert(!canPredict(bracket, id));
  first.matchups[0].votes = [];
  first.status = "upcoming";
  bracket.predictions = { [id]: bracket.entrants[0].id };
  assert(!canPredict(bracket, id));
  const before = buildPublicSnapshot(bracket, { rosterMemberId: id });
  restartBracket(bracket);
  const after = buildPublicSnapshot(bracket, { rosterMemberId: id });
  assert.notEqual(before.run, after.run);
  assert.equal(after.prediction, null);
  assert(canPredict(bracket, id));
});
test("restores use new player identities throughout the game", async () => {
  await writeStore({ brackets: [] });
  const { bracket } = await createBracket({ ...base, ...future() });
  const [red, blue] = bracket.rosterMembers.map((m) => m.id);
  const first = bracket.rounds[0],
    match = first.matchups[0];
  const vote = {
    id: "vote",
    rosterMemberId: red,
    entrantId: bracket.entrants[0].id,
    createdAt: first.startsAt,
  };
  match.votes = [vote];
  match.tiedVotes = [{ ...vote, id: "previous" }];
  first.closeRoster = { memberIds: [red, blue], awayIds: [blue] };
  bracket.voterBindings = { browser: red };
  bracket.memberClaims = { [red]: "registration" };
  bracket.predictions = { [red]: vote.entrantId };
  bracket.suggestions = { [blue]: "Chips" };
  bracket.voterEvents = [
    { id: "event", type: "claim", at: first.startsAt, rosterMemberId: red, client: null },
  ];
  const original = structuredClone(bracket);
  await restorePrivateCopy(bracket);
  assert.deepEqual(bracket, original);
  const clone = (await readStore()).brackets.find((g) => g.kind === "test")!;
  const [a, b] = clone.rosterMembers.map((m) => m.id);
  assert(!JSON.stringify(clone).includes(red));
  assert(!JSON.stringify(clone).includes(blue));
  assert.deepEqual(clone.voterBindings, {});
  assert.equal(clone.memberClaims, undefined);
  assert.deepEqual(clone.rounds[0].closeRoster, { memberIds: [a, b], awayIds: [b] });
  assert.equal(clone.rounds[0].matchups[0].votes[0].rosterMemberId, a);
  assert.equal(clone.rounds[0].matchups[0].tiedVotes?.[0].rosterMemberId, a);
  assert.equal(clone.voterEvents?.[0].rosterMemberId, a);
  assert.equal(clone.predictions?.[a], vote.entrantId);
  assert.equal(clone.suggestions?.[b], "Chips");
});

test("finished games keep the champion, personal prediction and picks without scores or highlights", async () => {
  await writeStore({ brackets: [] });
  const { bracket } = await createBracket({ ...base, ...future() });
  const player = bracket.rosterMembers[0].id;
  const first = bracket.rounds[0];
  const match = first.matchups[0];
  bracket.predictions = { [player]: match.entrantAId! };
  match.votes.push({
    id: "pick",
    rosterMemberId: player,
    entrantId: match.entrantAId!,
    createdAt: first.startsAt,
  });
  advanceBracket(bracket, new Date(first.endsAt));
  await writeStore({ brackets: [bracket] });
  const view = buildPublicSnapshot(bracket, { rosterMemberId: player });
  assert.equal(view.status, "completed");
  assert.equal(view.prediction, "Coffee");
  assert(!("correctPredictions" in view));
  const html = renderToStaticMarkup(createElement(PlayerTools, { game: view }));
  assert.match(html, /Champion<\/span><h2>Coffee/);
  assert.match(html, /Predicted champion · Coffee/);
  assert.match(html, /My picks/);
  assert(html.includes(first.label + " · Coffee"));
  assert.doesNotMatch(html, /correct|you called it|winner graphic/i);
  const archive = renderToStaticMarkup(createElement(Archive, { games: await archiveSummaries() }));
  assert.match(archive, /Search the archive/);
  assert.match(archive, /Coffee/);
  assert.doesNotMatch(archive, /most titles|biggest upset|closest contest/i);
});

test(
  "upgrading cached archive cards preserves tournament records",
  { skip: !process.env.DATABASE_URL },
  async () => {
    await writeStore({ brackets: [] });
    const { bracket } = await createBracket({ ...base, ...future() });
    const pool = globalThis.__workquizPgPool!;
    const before = await readStore();
    const original = (await pool.query("SELECT summary FROM workquiz_games WHERE id=$1", [bracket.id]))
      .rows[0];
    assert(original.summary);
    await pool.query("UPDATE workquiz_games SET summary=summary || $2::jsonb WHERE id=$1", [
      bracket.id,
      { closest: { margin: 1 }, upset: null },
    ]);
    globalThis.__workquizPgEnsured = undefined;
    assert.deepEqual(await readStore(), before);
    const after = (await pool.query("SELECT summary FROM workquiz_games WHERE id=$1", [bracket.id])).rows[0];
    assert.deepEqual(after, original);
  },
);
