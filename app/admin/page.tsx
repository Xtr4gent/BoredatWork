import { Reminder } from "@/components/OfficeControls";
import { advanceReadyBrackets } from "@/lib/workquiz/bracket";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminTopNav } from "@/components/AdminTopNav";
import { adminWorkspacePath } from "@/lib/workquiz/admin-sections";
import { findBracketByAdminToken, listAdminTournaments } from "@/lib/workquiz/bracket";
import { AdminList } from "@/components/AdminViews";
import { TournamentBrowser } from "@/components/TournamentBrowser";
export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ adminToken?: string; template?: string }>;
}) {
  const params = await searchParams;

  // Links from before the overhaul: /admin?adminToken=... and ?template=...
  if (params.template) {
    redirect(`/admin/new?template=${encodeURIComponent(params.template)}`);
  }
  if (params.adminToken) {
    const bracket = await findBracketByAdminToken(params.adminToken);
    if (bracket) {
      redirect(adminWorkspacePath(bracket.id));
    }
  }

  await advanceReadyBrackets();
  const tournaments = await listAdminTournaments();
  const active = tournaments.filter((entry) => ["on-voting", "running", "test"].includes(entry.status));
  const ties = active.filter((t) => t.ties);

  return (
    <main className="bw-admin-app">
      <AdminTopNav active="tournaments" />
      <div className="bw-admin-main">
        <section className="bw-admin-content">
          <div className="bw-section-panel active">
            <div className="bw-card-header-row bw-desk-heading">
              <div>
                <h1 className="bw-panel-title">Tournaments</h1>
              </div>
              <Link className="bw-btn bw-btn-lime" href="/admin/new">
                + New tournament
              </Link>
            </div>

            <section className="bw-card bw-command">
              <span className="bw-card-label">Host desk</span>
              <h2>{active.find((g) => g.isOnVoting)?.title ?? "Between games"}</h2>
              {ties.length > 0 && (
                <AdminList size={2} label="tie decisions" terms={ties.map((t) => t.title)}>
                  {ties.map((t) => (
                    <Link key={t.id} className="bw-record" href={adminWorkspacePath(t.id)}>
                      {t.title} · {t.ties} tie decisions waiting →
                    </Link>
                  ))}
                </AdminList>
              )}
              <div className="bw-tools">
                {active
                  .filter((g) => g.isOnVoting && g.deadline)
                  .map((g) => (
                    <Reminder key={g.id} title={g.title} deadline={g.deadline!} />
                  ))}
                {Object.entries({
                  calendar: "Calendar",
                  analytics: "Insights",
                  ideas: "Ideas",
                  activity: "Activity",
                  settings: "Office settings",
                  backup: "Backups",
                }).map(([tab, name]) => (
                  <Link
                    prefetch={false}
                    className="bw-btn bw-btn-outline"
                    key={tab}
                    href={"/admin/tools?tab=" + tab}
                  >
                    {name}
                  </Link>
                ))}
                <Link prefetch={false} className="bw-btn bw-btn-outline" href="/screen">
                  TV display ↗
                </Link>
              </div>
            </section>
            <TournamentBrowser tournaments={tournaments} />
            <details className="bw-fold bw-account">
              <summary>Download backup &amp; manage sign-in</summary>
              <div className="bw-card bw-card-header-row">
                <p className="bw-muted">
                  Save a copy of everything (every tournament, vote and name pick) as one file on this
                  computer. Keep the file private. Download a fresh one now and then; it&apos;s the only copy
                  outside the database.
                </p>
                <a className="bw-btn bw-btn-outline" download href="/api/admin/backup">
                  Download backup
                </a>
              </div>

              <div className="bw-card-title bw-tournament-group">Admin sign-in</div>
              <div className="bw-card bw-card-header-row">
                <p className="bw-muted">
                  A sign-in lasts 30 days on each device. Lost a phone or signed in on a shared computer? Sign
                  every device out, then sign in again here.
                </p>
                <form action="/api/admin/sessions/revoke" method="post">
                  <button className="bw-btn bw-btn-outline" type="submit">
                    Sign out everywhere
                  </button>
                </form>
              </div>
            </details>
          </div>
        </section>
      </div>
    </main>
  );
}
