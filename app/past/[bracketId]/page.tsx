import {getBrowserToken} from "@/lib/workquiz/auth";
import {rosterMemberIdForBrowser} from "@/lib/workquiz/voter";
import { notFound } from "next/navigation";

import { BracketClient } from "@/components/BracketClient";
import { buildPublicSnapshot, findBracketById } from "@/lib/workquiz/bracket";

export const dynamic = "force-dynamic";

export default async function PastBracketPage({
  params,
}: {
  params: Promise<{ bracketId: string }>;
}) {
  const { bracketId } = await params;
  const bracket = await findBracketById(bracketId);

  if (!bracket) {
    notFound();
  }

  if (bracket.kind === "test" || bracket.rounds.at(-1)?.status !== "closed" || !bracket.rounds.at(-1)?.matchups[0]?.winnerEntrantId) {
    notFound();
  }

  const browser=await getBrowserToken();
  const snapshot = buildPublicSnapshot(bracket,{rosterMemberId:browser?rosterMemberIdForBrowser(bracket,browser):null});
  snapshot.rosterMembers = [];

  return <BracketClient initialSnapshot={snapshot} mode="history" token={bracket.publicToken} />;
}
