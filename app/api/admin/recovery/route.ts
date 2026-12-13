import { isAdminAuthenticated } from "@/lib/workquiz/admin-auth";

import { recoveryCopy } from "@/lib/workquiz/store";
import { restorePrivateCopy } from "@/lib/workquiz/recovery";

export async function GET(req: Request) {
  if (!(await isAdminAuthenticated())) return new Response(null, { status: 401 });
  const game = await recoveryCopy(new URL(req.url).searchParams.get("copy") ?? "");
  if (!game) return new Response(null, { status: 404 });
  return Response.json(
    {
      kind: "boredatwork-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      store: { brackets: [game] },
    },
    {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": "attachment; filename=tournament-recovery.json",
      },
    },
  );
}
export async function POST(req: Request) {
  if (!(await isAdminAuthenticated())) return new Response(null, { status: 401 });
  const game = await recoveryCopy(new URL(req.url).searchParams.get("copy") ?? "");
  if (!game) return new Response(null, { status: 404 });
  const url = await restorePrivateCopy(game);
  return Response.json({ url });
}
