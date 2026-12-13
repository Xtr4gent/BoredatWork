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
  return (
    <main className="bw-vote-app">
      <section className="bw-page bw-stack">
        <nav className="bw-tools">
          <Link href="/">← Bored@Work</Link>
          <Link href="/voting">Current game →</Link>
        </nav>
        <h1 className="bw-topic-title">Hall of Fame</h1>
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
