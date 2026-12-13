"use client";
import { useState } from "react";
import type { PublicBracketSnapshot as Game } from "@/lib/workquiz/types";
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
      return name ? [{ name, label: r.label }] : [];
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
          <summary>My picks</summary>
          {prediction && <p>Predicted champion · {prediction}</p>}
          {picks.map((p, i) => (
            <div className="bw-record" key={i}>
              <span>
                {p.label} · {p.name}
              </span>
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
