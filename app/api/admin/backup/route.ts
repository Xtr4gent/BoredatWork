import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { ADMIN_AUTH, isAdminSessionValueCurrent } from "@/lib/workquiz/admin-auth";
import { readStore } from "@/lib/workquiz/store";

export const dynamic = "force-dynamic";

/**
 * Downloads everything the app has saved (every tournament, vote and name
 * pick) as one JSON file, so a copy exists outside the database.
 *
 * The proxy already keeps signed-out visitors away from /api/admin. The
 * session is checked again here because this hands over all the data at
 * once: it must not depend on the proxy's path list staying correct.
 *
 * The v1 envelope also restores into a fresh database with per-game storage.
 */
export async function GET(request: NextRequest) {
  const session = request.cookies.get(ADMIN_AUTH.sessionCookie)?.value;
  if (!(await isAdminSessionValueCurrent(session))) {
    return NextResponse.json({ error: "Admin authentication required." }, { status: 401 });
  }

  const exportedAt = new Date().toISOString();
  const body = JSON.stringify({ kind: "boredatwork-backup", version: 1, exportedAt, store: await readStore() });

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="boredatwork-backup-${exportedAt.slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
