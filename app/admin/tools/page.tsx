import type { ReactNode } from "react";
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
type Query = { tab?: string; page?: string; game?: string };

// Only render the visible rows and keep the host's place on Back and reload.
function ToolRows<T>({
  items,
  query,
  title,
  render,
  empty,
}: {
  items: T[];
  query: Query;
  title: (item: T) => string;
  render: (item: T, index: number) => ReactNode;
  empty: ReactNode;
}) {
  const filter = typeof query.game === "string" ? query.game.trim() : "";
  const rows = filter
    ? items.filter((item) => title(item).toLowerCase().includes(filter.toLowerCase()))
    : items;
  const size = 6;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1));
  const first = (page - 1) * size;
  const href = (page: number) => ({
    pathname: "/admin/tools",
    query: { tab: query.tab, game: filter, page },
  });
  return (
    <>
      {(items.length > size || filter) && (
        <div className="bw-list-controls">
          <form key={query.tab + ":" + filter} action="/admin/tools" method="get">
            <input type="hidden" name="tab" value={query.tab} />
            <input
              name="game"
              type="search"
              aria-label="Tournament title"
              placeholder="Tournament title"
              defaultValue={filter}
            />
            <button className="bw-btn bw-btn-outline" type="submit">
              Find
            </button>
            {filter && (
              <Link prefetch={false} href={"/admin/tools?tab=" + query.tab}>
                Clear
              </Link>
            )}
          </form>
          <span role="status">
            {rows.length
              ? first + 1 + "–" + Math.min(first + size, rows.length) + " of " + rows.length
              : "No matches"}
          </span>
          {pages > 1 && (
            <nav className="bw-pages" aria-label="Pages">
              {page > 1 && (
                <Link prefetch={false} href={href(page - 1)} aria-label="Previous page">
                  ‹
                </Link>
              )}
              <span>
                {page} / {pages}
              </span>
              {page < pages && (
                <Link prefetch={false} href={href(page + 1)} aria-label="Next page">
                  ›
                </Link>
              )}
            </nav>
          )}
        </div>
      )}
      {!items.length && empty}
      {rows.slice(first, first + size).map(render)}
    </>
  );
}

export default async function Tools({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  const panels = {
    calendar: "Calendar",
    analytics: "Insights",
    ideas: "Ideas",
    activity: "Activity",
    settings: "Office",
    backup: "Backups",
  };
  const tab = typeof params.tab === "string" && Object.hasOwn(panels, params.tab) ? params.tab : "calendar";
  const query = { ...params, tab };
  await advanceReadyBrackets();
  const tools = ["settings", "backup"].includes(tab);
  const { brackets, office } = await readStore(tools ? "metadata" : "all");
  const info = tools ? await operatingInfo() : { copies: [], used: 0, bytes: 0 };
  const ceiling = Number(process.env.WORKQUIZ_DAILY_PHOTO_LIMIT ?? 20);
  const games = brackets.filter((g) => g.kind !== "test" && g.status !== "disabled");
  const sessions = (tab === "calendar" || tab === "analytics" ? games : [])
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
        <nav className="bw-subnav bw-tools-nav" aria-label="Host tools">
          {Object.entries(panels).map(([slug, label]) => (
            <Link
              key={slug}
              aria-current={tab === slug ? "page" : undefined}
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
            <ToolRows
              query={query}
              items={sessions.filter(({ r }) => r.status !== "closed")}
              title={({ g }) => g.title}
              empty={
                <p>
                  No upcoming rounds. <Link href="/admin/new">Schedule a tournament →</Link>
                </p>
              }
              render={({ r, g }) => (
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
              )}
            />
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
              <ToolRows
                query={query}
                items={sessions.filter(({ r }) => r.status !== "upcoming").reverse()}
                title={({ g }) => g.title}
                empty={<p>Round activity will appear here.</p>}
                render={({ g, r }) => {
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
                }}
              />
            </section>
          </>
        )}
        {tab === "ideas" && (
          <section className="bw-card">
            <h2>Suggestions box</h2>
            <p className="bw-muted">One editable idea per player per game. Visible only to hosts.</p>
            <ToolRows
              query={query}
              items={games.flatMap((g) =>
                Object.entries(g.suggestions ?? {}).map(([id, idea]) => ({ id, idea, g })),
              )}
              title={({ g }) => g.title}
              empty={<p>No suggestions yet.</p>}
              render={({ g, id, idea }) => (
                <p className="bw-record" key={g.id + id}>
                  {idea} · {g.title}
                </p>
              )}
            />
          </section>
        )}
        {tab === "activity" && (
          <section className="bw-card">
            <h2>Recent activity</h2>
            <p className="bw-muted">
              Open a game to undo its latest eligible restart or shutdown in Settings.
            </p>
            <ToolRows
              query={query}
              items={log}
              title={({ g }) => g.title}
              empty={<p>No activity yet.</p>}
              render={({ at, text, g }, i) => (
                <Link className="bw-record" prefetch={false} key={i} href={"/admin/t/" + g.id + "/settings"}>
                  <span>
                    {stamp(at)} · {g.title}
                    <br />
                    {text}
                  </span>
                  <b>Settings →</b>
                </Link>
              )}
            />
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
            <ToolRows
              query={query}
              items={info.copies}
              title={(c) => c.title}
              empty={<p>Your first recovery copy will appear after a tournament update.</p>}
              render={(c) => (
                <div className="bw-record" key={c.seq}>
                  <span>
                    {c.title} · {stamp(c.saved)}
                    <br />
                    {c.label}
                  </span>
                  <Recover key={c.seq} seq={c.seq} />
                </div>
              )}
            />
          </section>
        )}
      </section>
    </main>
  );
}
