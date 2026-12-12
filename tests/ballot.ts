import { advanceBracket, ballotKey, castVote, findBracketByPublicToken } from "@/lib/workquiz/bracket";

// Simulate a browser submitting a choice from the current ballot.
export async function castCurrentVote(params: Omit<Parameters<typeof castVote>[0], "ballot">) {
  const bracket = await findBracketByPublicToken(params.publicToken);
  if (bracket) advanceBracket(bracket);
  const round = bracket?.rounds.find((item) => item.status === "live");
  const match = round?.matchups.find((item) => item.slot === params.matchupSlot);
  return castVote({ ...params, ballot: round && match ? ballotKey(round, match) : "" });
}
