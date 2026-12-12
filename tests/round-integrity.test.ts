import assert from "node:assert/strict";
import test from "node:test";
import { advanceBracket, advanceReadyBrackets, buildPublicSnapshot, castVote, createBracket, StaleBallotError } from "@/lib/workquiz/bracket";
import { nextClockTime, readStore, updateStore, writeStore } from "@/lib/workquiz/store";
import { config } from "@/proxy";
import { suggestEntrantPhotos } from "@/lib/workquiz/photo-scraper";

async function game(size: number, qualifiers = 0) {
  await writeStore({ brackets: [] });
  const entrants = Array.from({ length: size }, (_, i) => `Option ${i + 1}`);
  const { bracket } = await createBracket({
    title: "Clock test", seedingMode: "manual", entrants,
    directQualifierNames: entrants.slice(0, qualifiers),
    totalPlayers: 2, rosterMembers: ["One", "Two"],
    startsAt: new Date(Date.now() - 3600000).toISOString(), roundDurationHours: 2,
  });
  return bracket;
}

test("standard and play-in draws resolve byes without advancing a pending opponent", async () => {
  for (let size = 2; size <= 33; size++) {
    for (const qualifiers of size > 3 ? [0, 1, Math.floor(size / 2)] : [0]) {
      const bracket = await game(size, qualifiers);
      let matches = 0;
      for (const round of bracket.rounds) {
        const now = new Date(Date.parse(round.startsAt) + 1000);
        advanceBracket(bracket, now);
        advanceBracket(bracket, now);
        assert.equal(round.status, "live", `${size}/${qualifiers} round ${round.number}`);
        for (const match of round.matchups) {
          if (!match.entrantAId || !match.entrantBId) continue;
          assert.equal(match.status, "live");
          assert.equal(match.winnerEntrantId, null);
          match.votes.push({ id: match.id, entrantId: match.entrantAId, rosterMemberId: "one", createdAt: now.toISOString() });
          matches++;
        }
        advanceBracket(bracket, new Date(round.endsAt));
      }
      assert.equal(bracket.status, "completed");
      assert.equal(matches, size - 1);
      assert.ok(bracket.rounds.at(-1)?.matchups[0].winnerEntrantId);
    }
  }
});

test("a delayed click is rejected after the same slot is reused", async () => {
  const bracket = await game(4);
  const ballot = buildPublicSnapshot(bracket).rounds[0].matchups[0].ballot!;
  assert.ok(ballot);
  await updateStore((store) => {
    const current = store.brackets[0];
    current.voterBindings = { browser: current.rosterMembers[0].id };
    for (const round of current.rounds) {
      round.startsAt = new Date(Date.parse(round.startsAt) - 7200000).toISOString();
      round.endsAt = new Date(Date.parse(round.endsAt) - 7200000).toISOString();
    }
    for (const match of current.rounds[0].matchups) {
      match.votes.push({ id: match.id, entrantId: match.entrantAId!, rosterMemberId: "two", createdAt: current.rounds[0].startsAt });
    }
    return store;
  });
  await advanceReadyBrackets();
  const params = { publicToken: bracket.publicToken, browserToken: "browser", matchupSlot: 1, side: "B" as const };
  await assert.rejects(castVote({ ...params, ballot }), StaleBallotError);
  const saved = (await readStore()).brackets[0];
  assert.equal(saved.rounds[1].matchups[0].votes.length, 0);
  const current = buildPublicSnapshot(saved).rounds[1].matchups[0];
  const result = await castVote({ ...params, ballot: current.ballot! });
  assert.equal(result.rounds[1].matchups[0].votes[0].entrantId, saved.entrants[2].id);
});

test("the clock has no deadline between games or while waiting on a tie", async () => {
  await writeStore({ brackets: [] });
  assert.equal(await nextClockTime(), null);
  const bracket = await game(2);
  assert.equal(await nextClockTime(), Date.parse(bracket.rounds[0].endsAt));
  await advanceReadyBrackets(new Date(bracket.rounds[0].endsAt));
  assert.equal(await nextClockTime(), null);
});

test("photo lookup is covered by admin middleware, deduplicates names and honours a zero budget", async () => {
  assert.ok(config.matcher.includes("/api/images/:path*"));
  let calls = 0;
  const results = await suggestEntrantPhotos(["Same", "same", "Same"], {
    serperApiKey: "test", reserveSearch: async () => false,
    fetchImpl: async (url) => {
      assert.equal(new URL(String(url)).hostname, "commons.wikimedia.org");
      calls++;
      return Response.json({ query: { pages: {} } });
    },
  });
  assert.equal(calls, 1);
  assert.equal(results.length, 3);
});
