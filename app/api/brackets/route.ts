import { validRules, type Rules } from "@/lib/workquiz/office";
import { NextResponse } from "next/server";

import { adminWorkspacePath } from "@/lib/workquiz/admin-sections";
import { createBracket, markBracketAsCurrentPublic } from "@/lib/workquiz/bracket";
import { DEFAULT_ROUND_DURATION_HOURS } from "@/lib/workquiz/constants";
import type { BracketKind, EntrantInput } from "@/lib/workquiz/types";
import { normalizeContenderInputs, parseContendersFromText } from "@/lib/workquiz/contender-text";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    rules?: Rules;
    queued?: boolean;
    title?: string;
    kind?: BracketKind;
    entrants?: EntrantInput[];
    directQualifierNames?: string[];
    rosterMembers?: string[];
    seededEntrants?: EntrantInput[];
    entrantsText?: string;
    seedingMode?: "manual" | "random";
    startsAt?: string;
    endsAt?: string;
    totalPlayers?: number;
    roundDurationHours?: number;
    /** Launch: put this tournament on /voting straight away (public only). */
    publish?: boolean;
  };

  let entrants: ReturnType<typeof normalizeContenderInputs>;
  let seededEntrants: ReturnType<typeof normalizeContenderInputs> | undefined;
  try {
    entrants = body.entrants?.length
      ? normalizeContenderInputs(body.entrants)
      : parseContendersFromText(body.entrantsText ?? "");
    seededEntrants = body.seededEntrants?.length ? normalizeContenderInputs(body.seededEntrants) : undefined;
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid contender list." },
      { status: 400 },
    );
  }
  const rosterMembers = body.rosterMembers?.length ? body.rosterMembers : [];

  if (!body.title?.trim()) {
    return NextResponse.json({ error: "Title is required." }, { status: 400 });
  }

  if (entrants.length < 2) {
    return NextResponse.json({ error: "Add at least two entrants to create a bracket." }, { status: 400 });
  }

  if (rosterMembers.length < 2) {
    return NextResponse.json(
      { error: "Add at least two roster members to create the bracket." },
      { status: 400 },
    );
  }

  if (new Set(rosterMembers.map((member) => member.toLowerCase())).size !== rosterMembers.length) {
    return NextResponse.json({ error: "Roster names must be unique." }, { status: 400 });
  }

  if (
    body.rules &&
    (!validRules(body.rules) ||
      !body.startsAt ||
      !body.endsAt ||
      !Number.isFinite(Date.parse(body.startsAt)) ||
      !Number.isFinite(Date.parse(body.endsAt)))
  ) {
    return NextResponse.json({ error: "Check the schedule and opening hours." }, { status: 400 });
  }
  if (body.endsAt && new Date(body.endsAt).getTime() <= new Date(body.startsAt ?? "").getTime()) {
    return NextResponse.json(
      { error: "Round one end time must be later than the start time." },
      { status: 400 },
    );
  }

  try {
    const { bracket, adminToken } = await createBracket({
      queued: body.queued === true,
      rules: body.rules,
      title: body.title.trim(),
      kind: body.kind === "test" ? "test" : "public",
      entrants,
      directQualifierNames: body.directQualifierNames,
      rosterMembers,
      seededEntrants,
      seedingMode: body.seedingMode ?? "manual",
      startsAt: body.startsAt ?? new Date().toISOString(),
      endsAt: body.endsAt,
      totalPlayers: rosterMembers.length,
      roundDurationHours: body.roundDurationHours ?? DEFAULT_ROUND_DURATION_HOURS,
    });

    // Launch puts the tournament on /voting at once, replacing whatever was
    // there. Test tournaments never go on /voting.
    if (!body.queued && body.publish === true && body.kind !== "test") {
      await markBracketAsCurrentPublic(adminToken);
    }

    return NextResponse.json({
      publicUrl: "/voting",
      adminUrl: adminWorkspacePath(bracket.id),
      testUrl: `/test?adminToken=${encodeURIComponent(adminToken)}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return NextResponse.json(
      {
        error: /^(That overlaps|Queue a future|Check the date|Choose a time)/.test(message)
          ? message
          : "Check the tournament details and try again.",
      },
      { status: 400 },
    );
  }
}
