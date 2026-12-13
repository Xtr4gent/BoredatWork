"use client";
import Link from "next/link";
import { AdminList, AdminTabs, Pane } from "./AdminViews";
import { ADMIN_STATUS_TAG, adminWorkspacePath } from "@/lib/workquiz/admin-sections";

import type { AdminTournamentSummary } from "@/lib/workquiz/types";

const adminDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Toronto",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function TournamentRow({ tournament }: { tournament: AdminTournamentSummary }) {
  const tag = ADMIN_STATUS_TAG[tournament.status];
  const details = [
    tournament.currentRoundLabel,
    tournament.championName ? `Champion: ${tournament.championName}` : null,
    `${tournament.playerCount} player${tournament.playerCount === 1 ? "" : "s"}`,
    `${tournament.entrantCount} contenders`,
    tournament.startsAt ? `Starts ${adminDateFormatter.format(new Date(tournament.startsAt))}` : null,
  ].filter(Boolean);

  return (
    <div className="bw-tournament-row">
      <div>
        <div className="bw-tag-row">
          <span className={tag.className}>{tournament.queued ? "Queued" : tag.label}</span>
          {tournament.isOnVoting && tournament.status !== "on-voting" ? (
            <span className="bw-tag bw-tag-lime">Shown on /voting</span>
          ) : null}
        </div>
        <div className="bw-history-topic">{tournament.title}</div>
        <p className="bw-muted">{details.join(" · ")}</p>
      </div>
      <div className="bw-btn-row">
        <Link prefetch={false} className="bw-btn bw-btn-lime" href={adminWorkspacePath(tournament.id)}>
          Manage
        </Link>
        {tournament.status === "finished" ? (
          <Link
            prefetch={false}
            className="bw-btn bw-btn-outline"
            href={`/past/${encodeURIComponent(tournament.id)}`}
          >
            Results
          </Link>
        ) : null}
        {tournament.kind === "public" ? (
          <Link
            prefetch={false}
            className="bw-btn bw-btn-outline"
            href={`/admin/new?template=${encodeURIComponent(tournament.id)}`}
          >
            Reuse
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export function TournamentBrowser({ tournaments }: { tournaments: AdminTournamentSummary[] }) {
  const sections = [
    {
      value: "active",
      label: "Active",
      rows: tournaments.filter((t) => t.status === "on-voting" || (!t.queued && t.status === "running")),
      empty: "No active tournaments.",
    },
    {
      value: "queued",
      label: "Queued",
      rows: tournaments.filter((t) => t.queued && t.status === "running"),
      empty: "No games are queued.",
    },
    {
      value: "tests",
      label: "Tests",
      rows: tournaments.filter((t) => t.status === "test"),
      empty: "No private tests.",
    },
    {
      value: "history",
      label: "History",
      rows: tournaments.filter((t) => ["finished", "shut-down"].includes(t.status)),
      empty: "Finished and shut-down games will appear here.",
    },
  ];
  return (
    <AdminTabs label="Tournaments" initial={sections.find((s) => s.rows.length)?.value}>
      {sections.map(({ value, label, rows, empty }) => (
        <Pane key={value} value={value} label={label} count={rows.length}>
          {rows.length ? (
            <AdminList
              label="tournaments"
              size={4}
              terms={rows.map((t) => [t.title, t.championName, ADMIN_STATUS_TAG[t.status].label].join(" "))}
            >
              {rows.map((t) => (
                <TournamentRow key={t.id} tournament={t} />
              ))}
            </AdminList>
          ) : (
            <p className="bw-card bw-muted">{empty}</p>
          )}
        </Pane>
      ))}
    </AdminTabs>
  );
}
