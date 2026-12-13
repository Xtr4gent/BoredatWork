import Link from "next/link";
import { AdminTopNav } from "@/components/AdminTopNav";
import { OfficeControls, Recover } from "@/components/OfficeControls";
import { readStore, operatingInfo } from "@/lib/workquiz/store";
import { defaults, officeDay } from "@/lib/workquiz/office";
import { advanceReadyBrackets } from "@/lib/workquiz/bracket";
export const dynamic = "force-dynamic";
const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
  });
export default async function Tools({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab = "calendar" } = await searchParams;
  const panels = {
    calendar: "Calendar",
    analytics: "Insights",
    activity: "Activity",
    settings: "Office",
    backup: "Backups",
  };
  await advanceReadyBrackets();
  const tools = ["settings", "backup"].includes(tab);
  const { brackets, office } = await readStore(tools ? "metadata" : "all");
  const info = tools ? await operatingInfo() : { copies: [], used: 0, bytes: 0 };
  const ceiling = Number(process.env.WORKQUIZ_DAILY_PHOTO_LIMIT ?? 20);
  const games = brackets.filter((g) => g.kind !== "test" && g.status !== "disabled");
  const sessions = games
    .flatMap((g) => g.rounds.map((r) => ({ g, r })))
    .sort((a, b) => a.r.startsAt.localeCompare(b.r.startsAt));
  const log =
    tab === "activity"
      ? brackets
          .flatMap((g) =>
            [
              { at: g.createdAt, text: "Created" },
              ...(g.activity ?? []),
              ...(g.voterEvents ?? [])
                .filter((x) => ["release", "reset_all", "away", "back", "undo"].includes(x.type))
                .map((x) => ({ at: x.at, text: x.note ?? x.type.replaceAll("_", " ") })),
              ...(g.undo ? [{ at: g.undo.at, text: g.undo.action }] : []),
            ].map((e) => ({ ...e, g })),
          )
          .sort((a, b) => b.at.localeCompare(a.at))
      : [];
  return (
    <main className="bw-admin-app">
      <AdminTopNav active="tools" />
      <section className="bw-admin-content bw-stack">
        <h1 className="bw-panel-title">Host tools</h1>
        <nav className="bw-tools">
          {Object.entries(panels).map(([slug, label]) => (
            <Link
              key={slug}
              className={"bw-btn " + (tab === slug ? "bw-btn-lime" : "bw-btn-outline")}
              prefetch={false}
              href={"/admin/tools?tab=" + slug}
            >
              {label}
            </Link>
          ))}
        </nav>
        {tab === "calendar" && (
          <section className="bw-card">
            <h2>Round calendar</h2>
            <p className="bw-muted">
              Toronto time · Queued tournaments take over the voting page at opening. A game still in progress
              defers the next launch to the next allowed day.
            </p>
            {!sessions.some(({ r }) => r.status !== "closed") && (
              <p>
                No upcoming rounds. <Link href="/admin/new">Schedule a tournament →</Link>
              </p>
            )}
            {sessions
              .filter(({ r }) => r.status !== "closed")
              .map(({ r, g }) => (
                <Link
                  key={g.id + r.id}
                  className="bw-record"
                  href={"/admin/t/" + g.id + "/overview"}
                  prefetch={false}
                >
                  <span>
                    <b>{stamp(r.startsAt)}</b> –{" "}
                    {officeDay(r.startsAt) === officeDay(r.endsAt)
                      ? stamp(r.endsAt).split(", ").at(-1)
                      : stamp(r.endsAt)}
                    <br />
                    {g.title} · {r.label}
                  </span>
                  <strong>{g.queued ? "Queued" : r.status} →</strong>
                </Link>
              ))}
          </section>
        )}
        {tab === "analytics" && (
          <>
            <section className="bw-card">
              <h2>Participation by round</h2>
              <p className="bw-muted">
                Players who voted at least once. Rounds without a saved attendance list use the current
                roster.
              </p>
              {sessions
                .filter(({ r }) => r.status !== "upcoming")
                .reverse()
                .map(({ g, r }) => {
                  const voters = new Set(
                    r.matchups.flatMap((m) =>
                      [...m.votes, ...(m.tiedVotes ?? [])].map((v) => v.rosterMemberId),
                    ),
                  );
                  const eligible = new Set([
                    ...(r.closeRoster?.memberIds.filter((id) => !r.closeRoster?.awayIds.includes(id)) ??
                      g.rosterMembers.filter((p) => !p.away).map((p) => p.id)),
                    ...voters,
                  ]);
                  const pct = Math.round((100 * voters.size) / Math.max(eligible.size, 1));
                  return (
                    <div key={g.id + r.id} className="bw-record">
                      <span>
                        {officeDay(r.startsAt)} · {g.title} · {r.label}
                        <br />
                        <progress max="100" value={pct} />
                      </span>
                      <b>
                        {voters.size}/{eligible.size} · {pct}%
                      </b>
                    </div>
                  );
                })}
              {!sessions.length && <p>Round activity will appear here.</p>}
            </section>
            <section className="bw-card">
              <h2>Suggestions box</h2>
              <p className="bw-muted">One editable idea per player per game. Visible only to hosts.</p>
              {games.flatMap((g) =>
                Object.entries(g.suggestions ?? {}).map(([id, s]) => (
                  <p key={g.id + id}>
                    {s} · {g.title}
                  </p>
                )),
              )}
              {!games.some((g) => Object.keys(g.suggestions ?? {}).length) && <p>No suggestions yet.</p>}
            </section>
          </>
        )}
        {tab === "activity" && (
          <section className="bw-card">
            <h2>Recent activity</h2>
            <p className="bw-muted">
              Open a game to undo its latest eligible restart or shutdown in Settings.
            </p>
            {log.slice(0, 100).map(({ at, text, g }, i) => (
              <Link className="bw-record" prefetch={false} key={i} href={"/admin/t/" + g.id + "/settings"}>
                <span>
                  {stamp(at)} · {g.title}
                  <br />
                  {text}
                </span>
                <b>Settings →</b>
              </Link>
            ))}
          </section>
        )}
        {tab === "settings" && (
          <OfficeControls
            initial={office ?? { ...defaults, photoLimit: ceiling }}
            used={info.used}
            bytes={info.bytes}
            ceiling={ceiling}
          />
        )}
        {tab === "backup" && (
          <section className="bw-card">
            <h2>Backup centre</h2>
            <p>Save a full copy outside Railway. Downloads include private player records.</p>
            <a className="bw-btn bw-btn-lime" download href="/api/admin/backup">
              Download everything
            </a>
            <h3>Automatic recovery</h3>
            <p className="bw-muted">
              Up to five snapshots per public tournament in the same database, at round changes and before
              host edits. Showing the latest 50. Restore creates a private test with fresh access links.
            </p>
            {!info.copies.length && <p>Your first recovery copy will appear after a tournament update.</p>}
            {info.copies.map((c) => (
              <div className="bw-record" key={c.seq}>
                <span>
                  {c.title} · {stamp(c.saved)}
                  <br />
                  {c.label}
                </span>
                <Recover seq={c.seq} />
              </div>
            ))}
          </section>
        )}
      </section>
    </main>
  );
}
