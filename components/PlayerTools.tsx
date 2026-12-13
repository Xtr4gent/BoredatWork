"use client";
import { useState } from "react";
import type { PublicBracketSnapshot as Game } from "@/lib/workquiz/types";
function poster(title: string, winner: string, votes: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const c = canvas.getContext("2d");
  if (!c) return;
  const style = getComputedStyle(document.documentElement);
  const colour = (name: string) => style.getPropertyValue(name).trim();
  c.fillStyle = colour("--bg");
  c.fillRect(0, 0, 1200, 675);
  c.strokeStyle = colour("--accent");
  c.lineWidth = 4;
  c.strokeRect(32, 32, 1136, 611);
  c.textAlign = "center";
  for (const [text, y, size, ink] of [
    ["BORED@WORK   /   CHAMPION", 142, 36, "--accent"],
    [title, 256, 56, "--text"],
    [winner, 410, 104, "--accent"],
    [votes + " votes   •   " + location.host, 558, 32, "--text"],
  ] as const) {
    c.font = "bold " + size + "px " + colour("--font-display") + ", sans-serif";
    c.fillStyle = colour(ink);
    c.fillText(text, 600, y, 1040);
  }
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "champion.png";
  link.click();
}
export function PlayerTools({
  game,
  onSaved,
}: {
  game: Game;
  onSaved?: (data: Pick<Game, "prediction" | "suggestion">) => void;
}) {
  const [notice, set] = useState(""),
    [saving, pending] = useState(false);
  const [idea, edit] = useState("");
  const winner = game.rounds.at(-1)?.matchups[0]?.winnerName;
  const prediction = game.prediction;
  const picks = game.rounds.flatMap((r) =>
    r.matchups.flatMap((m) => {
      const side = m.voteState.votedSide;
      const name = side === "A" ? m.entrantA?.name : side === "B" ? m.entrantB?.name : null;
      return name ? [{ name, label: r.label, winner: m.winnerName }] : [];
    }),
  );
  const canPlay =
    !!onSaved &&
    !!game.selectedRosterMemberName &&
    !game.selectedRosterMemberAway &&
    game.kind === "public" &&
    game.isCurrentPublic;
  async function send(action: string, value: string) {
    pending(true);
    set("");
    try {
      const res = await fetch("/api/player", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: game.id, run: game.run, action, value }),
      });
      const data = await res.json();
      if (!res.ok) return set(data.error);
      onSaved?.({ prediction: data.prediction, suggestion: data.suggestion });
      set(action === "predict" ? "Prediction locked in." : "Suggestion sent to the host.");
      edit("");
    } catch {
      set("Could not save. Please try again.");
    } finally {
      pending(false);
    }
  }
  return (
    <div className="bw-player-tools">
      {winner && (
        <div className="bw-winner">
          <span className="eyebrow">Champion</span>
          <h2>{winner}</h2>
          {game.correctPredictions !== undefined && (
            <p>
              {game.correctPredictions} correct {game.correctPredictions === 1 ? "prediction" : "predictions"}{" "}
              {prediction === winner ? "· You called it!" : ""}
            </p>
          )}
          <button
            type="button"
            className="bw-btn bw-btn-outline"
            onClick={() => poster(game.title, winner, game.totalVotes)}
          >
            Save winner graphic ↓
          </button>
        </div>
      )}
      {canPlay &&
        !prediction &&
        !picks.length &&
        game.rounds[0]?.status !== "closed" &&
        !game.rounds[0]?.overtime &&
        game.rounds[0]?.status !== "tiebreaker" && (
          <details>
            <summary>Predict the champion</summary>
            <p className="bw-muted">One prediction before your first vote. Locks once submitted.</p>
            <form
              className="bw-tools"
              onSubmit={(e) => {
                e.preventDefault();
                void send("predict", String(new FormData(e.currentTarget).get("choice")));
              }}
            >
              <select required name="choice" aria-label="Champion prediction" defaultValue="">
                <option value="">Pick a contender</option>
                {game.entrants.map((e) => (
                  <option key={e.seed}>{e.name}</option>
                ))}
              </select>
              <button className="bw-btn bw-btn-lime" disabled={saving}>
                Lock prediction
              </button>
            </form>
          </details>
        )}
      {(prediction || picks.length > 0) && (
        <details>
          <summary>
            My picks
            {picks.some((p) => p.winner)
              ? " · " +
                picks.filter((p) => p.winner === p.name).length +
                " of " +
                picks.filter((p) => p.winner).length +
                " correct"
              : prediction
                ? " · " + prediction
                : ""}
          </summary>
          {prediction && <p>Predicted champion · {prediction}</p>}
          {picks.map((p, i) => (
            <div className="bw-record" key={i}>
              <span>
                {p.label} · {p.name}
              </span>
              <b>{p.winner ? (p.name === p.winner ? "Correct ✓" : "Out") : "Pending"}</b>
            </div>
          ))}
        </details>
      )}
      {canPlay && (
        <details>
          <summary>Suggest a topic or contenders</summary>
          <p className="bw-muted">
            {game.suggestion ?? "Your idea goes to the host. You can replace it here."}
          </p>
          <div className="bw-tools">
            <input
              aria-label="Your suggestion"
              maxLength={240}
              value={idea}
              onChange={(e) => edit(e.target.value)}
              placeholder="Best desk snack?"
            />
            <button
              className="bw-btn bw-btn-outline"
              disabled={saving || !idea.trim()}
              onClick={() => send("suggest", idea)}
            >
              Save idea
            </button>
          </div>
        </details>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
