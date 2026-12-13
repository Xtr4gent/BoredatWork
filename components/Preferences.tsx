"use client";
import { useEffect, useState } from "react";
export function Preferences() {
  const [open, show] = useState(false);
  const [light, set] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("bw.theme") === "light") {
        document.documentElement.dataset.theme = "light";
        requestAnimationFrame(() => set(true));
      }
    } catch {}
  }, []);
  useEffect(() => {
    if (!open) return;
    function dismiss(e: KeyboardEvent) {
      if (e.key === "Escape") show(false);
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [open]);
  return (
    <aside className="bw-preferences">
      {open && (
        <section className="panel">
          <button
            type="button"
            className="pill"
            onClick={() => {
              const theme = light ? "dark" : "light";
              document.documentElement.dataset.theme = theme;
              set(!light);
              try {
                localStorage.setItem("bw.theme", theme);
              } catch {}
            }}
          >
            Use {light ? "dark" : "light"} mode
          </button>
          <p>
            Install from your browser menu or choose Share → Add to Home Screen. Voting needs an internet
            connection.
          </p>
        </section>
      )}
      <button
        aria-label="Appearance and installation"
        aria-expanded={open}
        onClick={() => show(!open)}
        type="button"
      >
        {open ? "×" : light ? "☾" : "☀"}
      </button>
    </aside>
  );
}
