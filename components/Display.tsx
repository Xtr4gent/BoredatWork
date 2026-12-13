"use client";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "./Clock";
export function Display({
  office,
  title,
  voters,
  eligible,
  winner,
  phase,
  at,
  rounds,
}: {
  office: string;
  title: string;
  voters: number;
  eligible: number;
  winner: string | null;
  phase?: string;
  at?: string;
  rounds: { label: string; games: { a?: string; b?: string; winner: string | null }[] }[];
}) {
  const [url, set] = useState("");
  const router = useRouter();
  useEffect(() => {
    const init = setTimeout(() => set(location.origin + "/voting"), 0);
    const refresh = () => {
      if (!document.hidden && navigator.onLine) router.refresh();
    };
    const delay = phase === "live" ? 15000 : phase === "tiebreaker" ? 30000 : 900000;
    const id = setInterval(refresh, delay);
    window.addEventListener("online", refresh);
    let timer: number;
    function check() {
      if (!at || phase !== "upcoming") return;
      const left = Date.parse(at) - Date.now();
      if (left <= 0) refresh();
      else timer = window.setTimeout(check, Math.min(left + 1000, 2147483647));
    }
    check();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      clearInterval(id);
      clearTimeout(timer);
      clearTimeout(init);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [phase, at, router]);
  return (
    <main className="bw-vote-app bw-screen">
      <div className="bw-tools">
        <Link href="/" prefetch={false}>
          ← {office}
        </Link>
        <button className="bw-btn bw-btn-outline" onClick={() => router.refresh()}>
          Refresh
        </button>
        <button
          className="bw-btn bw-btn-outline"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : document.documentElement.requestFullscreen?.()
          }
        >
          Full screen
        </button>
      </div>
      <header>
        <div>
          <span className="eyebrow">
            {winner
              ? "Champion"
              : phase === "live"
                ? "Voting open"
                : phase === "tiebreaker"
                  ? "Tie decision"
                  : phase
                    ? "Up next"
                    : "Office tournaments"}
          </span>
          <h1>{winner ?? title}</h1>
          {winner ? (
            <h2>{title}</h2>
          ) : (
            phase === "live" && (
              <h2>
                {voters} / {eligible} finished voting
              </h2>
            )
          )}
          {at && phase !== "tiebreaker" && (
            <strong>
              {phase === "live" ? "Closes" : "Opens"} in <Clock at={at} />
            </strong>
          )}
        </div>
        {url && (
          <a href="/voting" className="bw-qr">
            <QRCodeSVG size={176} marginSize={3} value={url} />
            {phase === "live" ? "Scan to vote" : "Scan for the bracket"}
          </a>
        )}
      </header>
      <div className="bw-display-grid">
        {rounds.map((r, i) => (
          <section key={i}>
            <h3>{r.label}</h3>
            {r.games.map((g, j) => (
              <div className="bw-tv-match" key={j}>
                <span className={g.a === g.winner ? "won" : ""}>{g.a ?? "TBD"}</span>
                <span className={g.b === g.winner ? "won" : ""}>{g.b ?? "—"}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}
