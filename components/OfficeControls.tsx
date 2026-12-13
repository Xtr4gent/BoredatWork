"use client";
import { AdminTabs, Pane, AdminList } from "./AdminViews";
import { useState } from "react";
import type { Office, Rules } from "@/lib/workquiz/office";
export function RuleFields({ rules, change }: { rules: Rules; change: (r: Rules) => void }) {
  return (
    <div className="bw-rule-fields">
      <label>
        Opens · Toronto
        <input
          type="time"
          value={rules.opens}
          onChange={(e) => change({ ...rules, opens: e.target.value })}
        />
      </label>
      <label>
        Closes · Toronto
        <input
          type="time"
          value={rules.closes}
          onChange={(e) => change({ ...rules, closes: e.target.value })}
        />
      </label>
      <label>
        Tie decision
        <select
          value={rules.ties}
          onChange={(e) => change({ ...rules, ties: e.target.value as Rules["ties"] })}
        >
          <option value="manual">Host chooses</option>
          <option value="random">Random draw</option>
          <option value="sudden">Sudden death</option>
        </select>
      </label>
      <label>
        <span>
          <input
            type="checkbox"
            checked={rules.weekdays}
            onChange={(e) => change({ ...rules, weekdays: e.target.checked })}
          />{" "}
          Skip weekends
        </span>
      </label>
      {rules.ties === "sudden" && (
        <p className="bw-muted">
          Tied matchups reopen for five minutes. First vote wins each tie. The host decides any left
          unanswered.
        </p>
      )}
      <label>
        Skip a holiday or closure
        <input
          type="date"
          value=""
          onChange={(e) => {
            if (e.target.value && rules.holidays.length < 120)
              change({ ...rules, holidays: [...new Set([...rules.holidays, e.target.value])].sort() });
          }}
        />
      </label>
      <div className="bw-btn-row">
        {rules.holidays.map((d) => (
          <button
            type="button"
            className="bw-btn bw-btn-outline"
            key={d}
            onClick={() => change({ ...rules, holidays: rules.holidays.filter((x) => x !== d) })}
          >
            {d} ×
          </button>
        ))}
      </div>
    </div>
  );
}
export function OfficeControls({
  initial,
  used,
  bytes,
  ceiling,
}: {
  initial: Office;
  used: number;
  bytes: number;
  ceiling: number;
}) {
  const [o, set] = useState(initial),
    [message, msg] = useState(""),
    [busy, lock] = useState(false);
  const [saved, remember] = useState(initial);
  const [bulk, write] = useState(""),
    [group, setGroup] = useState("");
  function update(index: number, field: Partial<Office["directory"][number]>) {
    set({ ...o, directory: o.directory.map((p, i) => (i === index ? { ...p, ...field } : p)) });
  }
  async function save() {
    lock(true);
    msg("");
    try {
      const res = await fetch("/api/admin/office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(o),
      });
      if (!res.ok) return msg((await res.json()).error || "Reload and try again.");
      const next = { ...o, revision: o.revision + 1 };
      remember(next);
      set((current) => (current === o ? next : { ...current, revision: next.revision }));
      msg("Saved. New games will use these defaults.");
    } catch {
      msg("Could not save. Check your connection and retry.");
    } finally {
      lock(false);
    }
  }
  return (
    <div className="bw-stack">
      <AdminTabs label="Office settings">
        <Pane value="directory" label="Directory" count={o.directory.length}>
          <section className="bw-card" id="directory">
            <h2>Player directory</h2>
            <p className="bw-muted">Defaults for new games. Use Players → Attendance for today.</p>
            <details className="bw-fold" open={!o.directory.length || !!bulk}>
              <summary>Add names or a group</summary>
              <div className="bw-rule-fields">
                <label>
                  Names, one per line
                  <textarea rows={3} value={bulk} onChange={(e) => write(e.target.value)} />
                </label>
                <label>
                  Group
                  <input placeholder="Optional" value={group} onChange={(e) => setGroup(e.target.value)} />
                </label>
                <button
                  className="bw-btn bw-btn-outline"
                  disabled={!bulk.trim()}
                  onClick={() => {
                    const names = bulk
                      .split("\n")
                      .map((n) => n.trim())
                      .filter(Boolean);
                    set({
                      ...o,
                      directory: [
                        ...o.directory,
                        ...names.map((name) => ({ name, group: group.trim(), away: false })),
                      ],
                    });
                    write("");
                  }}
                >
                  Add to list
                </button>
              </div>
            </details>
            <AdminList label="directory" jump={o.directory.map((p) => p.name)} size={3}>
              {o.directory.map((p, i) => (
                <div className="bw-person" key={i}>
                  <input
                    aria-label={"Name " + (i + 1)}
                    value={p.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                  <input
                    aria-label={"Group " + (i + 1)}
                    value={p.group}
                    onChange={(e) => update(i, { group: e.target.value })}
                    placeholder="Group"
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={p.away}
                      onChange={(e) => update(i, { away: e.target.checked })}
                    />{" "}
                    Away
                  </label>
                  <button
                    className="bw-btn bw-btn-outline"
                    onClick={() => set({ ...o, directory: o.directory.filter((_, j) => i !== j) })}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </AdminList>
          </section>
        </Pane>
        <Pane value="rules" label="Game defaults">
          <section className="bw-card">
            <h2>Game defaults</h2>
            <label>
              Office name on the homepage and TV
              <input maxLength={50} value={o.name} onChange={(e) => set({ ...o, name: e.target.value })} />
            </label>
            <RuleFields rules={o.rules} change={(rules) => set({ ...o, rules })} />
          </section>
        </Pane>
        <Pane value="cost" label="Costs">
          <section className="bw-card">
            <h2>Cost monitor</h2>
            <p>
              {used} of {Math.min(ceiling, o.photoLimit)} paid photo attempts today ·{" "}
              {(bytes / 1048576).toFixed(2)} MB in games and recovery copies
            </p>
            <p className="bw-muted">
              Set retries to zero for free searches only. Deployment maximum of {ceiling} per Toronto day.
            </p>
            <div className="bw-rule-fields">
              <label>
                Daily retry limit
                <input
                  type="number"
                  min={0}
                  max={ceiling}
                  value={o.photoLimit}
                  onChange={(e) => set({ ...o, photoLimit: Number(e.target.value) })}
                />
              </label>
              <label>
                Monthly target · US$
                <input
                  type="number"
                  min={0}
                  step=".01"
                  value={o.budget}
                  onChange={(e) => set({ ...o, budget: Number(e.target.value) })}
                />
              </label>
              <label>
                Usage month
                <input
                  type="month"
                  value={o.usageMonth}
                  onChange={(e) => set({ ...o, usageMonth: e.target.value })}
                />
              </label>
              <label>
                Railway usage · US$
                <input
                  type="number"
                  min={0}
                  step=".01"
                  value={o.usage}
                  onChange={(e) => set({ ...o, usage: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="bw-muted">
              Enter the project total from{" "}
              <a href="https://railway.com/workspace/usage" target="_blank" rel="noreferrer">
                Railway usage ↗
              </a>
              . No billing connection required.
            </p>
            {o.usageMonth && (
              <>
                <progress value={o.usage} max={o.budget || 1} />
                <p role="status">
                  {o.usage >= o.budget
                    ? "Target reached"
                    : "US$" + (o.budget - o.usage).toFixed(2) + " remaining"}{" "}
                  · {o.usageMonth}
                </p>
              </>
            )}
          </section>
        </Pane>
      </AdminTabs>
      <div className="bw-save">
        <button className="bw-btn bw-btn-lime" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save office settings"}
        </button>
        <span role="status">
          {o !== saved && (!message || message.startsWith("Saved."))
            ? "Unsaved changes"
            : message || "Applies to all three tabs"}
        </span>
      </div>
    </div>
  );
}
export function Recover({ seq }: { seq: string }) {
  const [status, set] = useState("");
  return (
    <>
      <a className="bw-btn bw-btn-outline" href={"/api/admin/recovery?copy=" + seq} download>
        Download
      </a>
      <button
        className="bw-btn bw-btn-outline"
        disabled={status === "Restoring…"}
        onClick={async () => {
          if (!confirm("Create a separate private test copy? Your public game stays as it is.")) return;
          set("Restoring…");
          try {
            const res = await fetch("/api/admin/recovery?copy=" + seq, { method: "POST" });
            if (!res.ok) throw Error();
            location.assign((await res.json()).url);
          } catch {
            set("Copy unavailable. Refresh to check newer saves.");
          }
        }}
      >
        Restore as test
      </button>
      <span role="status">{status}</span>
    </>
  );
}
export function Reminder({ title, deadline }: { title: string; deadline: string }) {
  const [label, set] = useState("Copy Teams reminder");
  return (
    <button
      type="button"
      className="bw-btn bw-btn-outline"
      onClick={async () => {
        const text =
          "Time to vote in " +
          title +
          "! Voting closes " +
          new Date(deadline).toLocaleString("en-CA", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "America/Toronto",
          }) +
          " ET. " +
          location.origin +
          "/voting";
        try {
          await navigator.clipboard.writeText(text);
          set("Copied ✓");
        } catch {
          window.prompt("Copy your reminder", text);
        }
      }}
    >
      {label}
    </button>
  );
}
