import { NextResponse } from "next/server";

import { isAdminAuthenticated } from "@/lib/workquiz/admin-auth";
import { getOrCreateBrowserToken, getRememberedClaim } from "@/lib/workquiz/auth";
import {
  buildPublicSnapshot,
  castVote,
  StaleBallotError,
  findBracketByPublicToken,
} from "@/lib/workquiz/bracket";
import { getClientInfo } from "@/lib/workquiz/client-info";
import { rememberedEntryForBracket, rosterMemberIdForBrowser } from "@/lib/workquiz/voter";

export async function POST(
  request: Request,
  context: { params: Promise<{ publicToken: string }> },
) {
  const { publicToken } = await context.params;
  const bracket = await findBracketByPublicToken(publicToken);
  const body = (await request.json().catch(() => null)) as {
    ballot?: string;
    matchupSlot?: number;
    side?: "A" | "B";
  };

  if (!bracket || bracket.status === "disabled") {
    return NextResponse.json({ error: "Bracket not available." }, { status: 404 });
  }

  if ((bracket.kind ?? "public") === "test" && !(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Bracket not available." }, { status: 404 });
  }

  if (!body || typeof body.ballot !== "string") {
    return NextResponse.json({ error: new StaleBallotError().message }, { status: 409 });
  }
  if (typeof body.matchupSlot !== "number" || (body.side !== "A" && body.side !== "B")) {
    return NextResponse.json({ error: "matchupSlot and side are required." }, { status: 400 });
  }

  const browserToken = await getOrCreateBrowserToken();
  const remembered = rememberedEntryForBracket(bracket, await getRememberedClaim());

  try {
    const updatedBracket = await castVote({
      publicToken,
      browserToken,
      ballot: body.ballot,
      matchupSlot: body.matchupSlot,
      side: body.side,
      remembered,
      client: getClientInfo(request, browserToken),
    });

    const rosterMemberId = rosterMemberIdForBrowser(updatedBracket, browserToken);
    return NextResponse.json(
      buildPublicSnapshot(updatedBracket, {
        rosterMemberId,
      }),
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Vote failed." },
      { status: error instanceof StaleBallotError ? 409 : 400 },
    );
  }
}
