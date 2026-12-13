"use client";
import { useState } from "react";
import Link from "next/link";
import type { PublicSummary } from "@/lib/workquiz/store";
import { officeDay } from "@/lib/workquiz/office";
export function Archive({ games }: { games: PublicSummary[] }) {
  const [query, search] = useState("");
  const hits = games.filter((g) =>
    [g.title, ...g.entrantNames].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  const champions = new Map<string, number>();
  for (const g of games)
    if (g.winnerName) champions.set(g.winnerName, (champions.get(g.winnerName) ?? 0) + 1);
  const top = [...champions].sort((a, b) => b[1] - a[1])[0];
  const upset = games
    .map((g) => g.upset)
    .filter((v) => !!v)
    .sort((a, b) => b.gap - a.gap)[0];
  const close = games
    .map((g) => g.closest)
    .filter((v) => !!v)
    .sort((a, b) => a.margin - b.margin)[0];
  return (
    <main className="bw-vote-app">
      <section className="bw-page bw-stack">
        <nav className="bw-tools">
          <Link href="/">← Bored@Work</Link>
          <Link href="/voting">Current game →</Link>
        </nav>
        <h1 className="bw-topic-title">Hall of Fame</h1>
        <div className="bw-honours">
          {top && (
            <article className="bw-card">
              <span className="eyebrow">Most titles</span>
              <h2>{top[0]}</h2>
              {top[1]} {top[1] === 1 ? "win" : "wins"}
            </article>
          )}
          {upset && (
            <article className="bw-card">
              <span className="eyebrow">Biggest upset</span>
              <h2>{upset.name}</h2>Beat {upset.opponent} · {upset.gap} seeds apart
            </article>
          )}
          {close && (
            <article className="bw-card">
              <span className="eyebrow">Closest contest</span>
              <h2>{close.name}</h2>vs {close.opponent} ·{" "}
              {close.margin === 0 ? "Tiebreak" : close.margin + " vote margin"}
            </article>
          )}
        </div>
        <label>
          Find a tournament or contender
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Search the archive"
          />
        </label>
        <p className="bw-muted" role="status">
          {hits.length} results · Open a bracket to see your picks on this device.
        </p>
        {hits.map((g) => (
          <Link prefetch={false} className="bw-record" href={"/past/" + g.id} key={g.id}>
            <span>
              {officeDay(g.tournamentDate)} · {g.votes} votes
              <br />
              <b>{g.title}</b>
            </span>
            <strong>{g.winnerName} ↗</strong>
          </Link>
        ))}
      </section>
    </main>
  );
}
