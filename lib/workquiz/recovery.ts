import { nanoid } from "nanoid";
import { updateStore } from "./store";
import { hashValue } from "./utils";
import type { BracketRecord } from "./types";
export async function restorePrivateCopy(source: BracketRecord) {
  const game = structuredClone(source);
  game.id = nanoid();
  game.title = "Recovered · " + game.title;
  game.kind = "test";
  game.queued = false;
  game.isCurrentPublic = false;
  game.adminTokenHash = hashValue(nanoid(32));
  game.publicToken = nanoid(16);
  // Remembered names are keyed by member, even across tournaments.
  const ids = new Map<string, string>();
  const rekey = (old: string) => {
    const id = ids.get(old) ?? nanoid();
    ids.set(old, id);
    return id;
  };
  for (const member of game.rosterMembers) member.id = rekey(member.id);
  for (const round of game.rounds) {
    if (round.closeRoster) {
      round.closeRoster.memberIds = round.closeRoster.memberIds.map(rekey);
      round.closeRoster.awayIds = round.closeRoster.awayIds.map(rekey);
    }
    for (const match of round.matchups) {
      for (const vote of [...match.votes, ...(match.tiedVotes ?? [])]) {
        vote.rosterMemberId = rekey(vote.rosterMemberId);
      }
    }
  }
  for (const event of game.voterEvents ?? []) {
    if (event.rosterMemberId) event.rosterMemberId = rekey(event.rosterMemberId);
  }
  for (const field of ["predictions", "suggestions"] as const) {
    const values = game[field];
    if (values)
      game[field] = Object.fromEntries(Object.entries(values).map(([id, value]) => [rekey(id), value]));
  }
  game.voterBindings = {};
  delete game.memberClaims;
  delete game.undo;
  await updateStore((store) => ({ ...store, brackets: [...store.brackets, game] }));
  return "/admin/t/" + game.id + "/overview";
}
