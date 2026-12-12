import { INTERNAL_SCHEDULER_HEADER } from "./constants";

// Keep a scheduled game awake, including the gap between daily rounds.
// Without a pending transition the timer stops until a committed write wakes it.
export function startRoundClock(port: number, secret: string) {
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let pending = false;
  let stopped = false;
  let failing = false;
  function schedule(delay = 0) {
    if (stopped) return;
    if (running) {
      pending = true;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
    timer.unref();
  }
  async function tick() {
    running = true;
    let delay: number | null = null;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/internal/round-advance`, {
        method: "POST",
        headers: { [INTERNAL_SCHEDULER_HEADER]: secret },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { due } = await response.json();
      if (due !== null) {
        if (!Number.isFinite(due)) throw new Error("Invalid deadline");
        delay = Math.max(1000, Math.min(due - Date.now(), 120000));
      }
      failing = false;
    } catch (error) {
      if (!failing) console.warn("[round-clock] check failed", error);
      failing = true;
      delay = 30000;
    } finally {
      running = false;
      if (pending) schedule();
      else if (delay !== null) schedule(delay);
      pending = false;
    }
  }
  globalThis.__workquizWakeClock = schedule;
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    delete globalThis.__workquizWakeClock;
  };
}
