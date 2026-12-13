import { NextResponse } from "next/server";

import { getOverview } from "@/lib/workquiz/bracket";
import { DEFAULT_LANDING_HISTORY } from "@/lib/workquiz/landing-history";

export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
  const compact = request && new URL(request.url).searchParams.get("live") === "1";
  const { current, history: past } = await getOverview(!compact);
  const live = current?.live ?? false;
  if (compact && new URL(request!.url).searchParams.has("card"))
    return NextResponse.json(current, { headers: { "Cache-Control": "no-store" } });
  if (compact)
    return NextResponse.json({ live, title: current?.title ?? null }, { headers: { "Cache-Control": "no-store" } });
  const history = past.map((item) => ({
    topic: item.title,
    winner: item.winnerName,
    tournamentDate: item.tournamentDate,
    runners: item.entrantNames,
  }));

  return NextResponse.json(
    {
      live,
      hasCurrentBracket: current !== null,
      currentTitle: current?.title ?? null,
      currentUrl: "/voting",
      adminUrl: "/admin",
      history: history.length > 0 ? history : DEFAULT_LANDING_HISTORY,
    },
    {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    },
  );
}
