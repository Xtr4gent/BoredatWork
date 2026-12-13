"use client";
import { Children, isValidElement, useId, useRef, useState, type ReactElement, type ReactNode } from "react";

type PanelProps = { value: string; label: string; count?: number; children: ReactNode };
export function Pane({ children }: PanelProps) {
  return children;
}

// Only mount the selected view. Editable values belong to the parent form.
export function AdminTabs({
  label,
  initial,
  children,
}: {
  label: string;
  initial?: string;
  children: ReactNode;
}) {
  const prefix = useId();
  const tabs = Children.toArray(children).filter(
    (child): child is ReactElement<PanelProps> => isValidElement<PanelProps>(child) && child.type === Pane,
  );
  const [chosen, choose] = useState<string>();
  const bar = useRef<HTMLDivElement>(null);
  const active =
    tabs.find((t) => t.props.value === chosen) ?? tabs.find((t) => t.props.value === initial) ?? tabs[0];
  if (!active) return null;
  return (
    <div className="bw-views">
      <div role="tablist" aria-label={label} className="bw-subnav" ref={bar}>
        {tabs.map(({ props: { value, label, count } }, i) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={prefix + value}
            aria-selected={value === active.props.value}
            aria-controls={prefix + "panel-" + value}
            tabIndex={value === active.props.value ? 0 : -1}
            onClick={() => choose(value)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (i + 1) % tabs.length
                  : event.key === "ArrowLeft"
                    ? (i + tabs.length - 1) % tabs.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : -1;
              if (next < 0) return;
              event.preventDefault();
              choose(tabs[next].props.value);
              bar.current?.querySelectorAll("button")[next]?.focus();
            }}
          >
            {label}
            {count !== undefined && <span>{count}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.props.value}
          role="tabpanel"
          tabIndex={0}
          hidden={t !== active}
          aria-labelledby={prefix + t.props.value}
          id={prefix + "panel-" + t.props.value}
        >
          {t === active && t.props.children}
        </div>
      ))}
    </div>
  );
}

// Keep the filter and paging controls above the rows, even as live counts change.
export function AdminList({
  children,
  terms,
  jump,
  size = 6,
  label,
  className,
  header,
}: {
  children: ReactNode;
  terms?: string[];
  jump?: string[];
  size?: number;
  label: string;
  className?: string;
  header?: ReactNode;
}) {
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const rows = Children.toArray(children);
  const needle = query.trim().toLowerCase();
  const matches = needle && terms ? rows.filter((_, i) => terms[i]?.toLowerCase().includes(needle)) : rows;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const current = Math.min(page, pages - 1);
  const start = current * size;
  return (
    <>
      {(rows.length > size || query) && (
        <div className="bw-list-controls">
          {jump && (
            <select
              aria-label="Find player page"
              value=""
              onChange={(e) => go(Math.floor(Number(e.target.value) / size))}
            >
              <option value="" disabled>
                Find a player…
              </option>
              {jump.map((name, i) => (
                <option key={i} value={i}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {terms && (
            <input
              type="search"
              aria-label={"Search " + label}
              placeholder={"Search " + label}
              value={query}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onChange={(e) => {
                search(e.target.value);
                go(0);
              }}
            />
          )}
          <span role="status">
            {matches.length
              ? start + 1 + "–" + Math.min(start + size, matches.length) + " of " + matches.length
              : "No matches"}
          </span>
          {pages > 1 && (
            <div className="bw-pages">
              <button
                type="button"
                aria-label={"Previous " + label}
                disabled={!current}
                onClick={() => go(current - 1)}
              >
                ‹
              </button>
              <select
                aria-label={"Page of " + label}
                value={current}
                onChange={(e) => go(Number(e.target.value))}
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i}>
                    {i + 1} / {pages}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={"Next " + label}
                disabled={current === pages - 1}
                onClick={() => go(current + 1)}
              >
                ›
              </button>
            </div>
          )}
        </div>
      )}
      <div className={className} role={header ? "table" : undefined}>
        {header}
        {matches.slice(start, start + size)}
      </div>
    </>
  );
}
