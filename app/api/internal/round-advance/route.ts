import { NextResponse } from "next/server";

import { advanceReadyBrackets } from "@/lib/workquiz/bracket";
import { INTERNAL_SCHEDULER_HEADER } from "@/lib/workquiz/constants";
import { nextClockTime } from "@/lib/workquiz/store";
import { readSecret } from "@/lib/workquiz/secrets";

export async function POST(request: Request) {
  const expected = readSecret("WORKQUIZ_CRON_SECRET");
  const actual = request.headers.get(INTERNAL_SCHEDULER_HEADER);

  if (actual !== expected) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let due = await nextClockTime();
  if (due !== null && due <= Date.now()) {
    await advanceReadyBrackets();
    due = await nextClockTime();
  }
  return NextResponse.json({ ok: true, due });
}
