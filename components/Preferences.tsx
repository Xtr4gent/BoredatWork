"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
export function Preferences() {
  const [open, show] = useState(false);
  const [light, set] = useState(false);
  const router = useRouter();
  useEffect(() => {
    try {
      if (localStorage.getItem("bw.theme") === "light") {
        document.documentElement.dataset.theme = "light";
        requestAnimationFrame(() => set(true));
      }
    } catch {}
    function shortcut(e: KeyboardEvent) {
      if (e.key === "Escape") show(false);
      if (
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.repeat ||
        /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName)
      )
        return;
      if (e.code === "KeyT") {
        e.preventDefault();
        show((v) => !v);
      }
      if (e.code === "KeyV") {
        e.preventDefault();
        router.push("/voting");
      }
      if (e.code === "KeyA") {
        e.preventDefault();
        router.push("/archive");
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [router]);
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
          <small>
            Alt + T · Preferences
            <br />
            Alt + V · Vote
            <br />
            Alt + A · Archive
          </small>
        </section>
      )}
      <button
        aria-label="Appearance and shortcuts"
        aria-expanded={open}
        onClick={() => show(!open)}
        type="button"
      >
        {open ? "×" : light ? "☾" : "☀"}
      </button>
    </aside>
  );
}
