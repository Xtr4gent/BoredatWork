"use client";
import { useEffect, useState } from "react";
export function Clock({ at }: { at: string }) {
  const [left, set] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) set(Math.max(0, Math.ceil((Date.parse(at) - Date.now()) / 1000)));
    };
    const id = setInterval(tick, 1000);
    const start = setTimeout(tick, 0);
    return () => {
      clearInterval(id);
      clearTimeout(start);
    };
  }, [at]);
  if (left === null) return <>––:––</>;
  return (
    <>
      {left >= 86400 ? Math.floor(left / 86400) + "d " : ""}
      {[Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60]
        .map((x) => String(x).padStart(2, "0"))
        .join(":")}
    </>
  );
}
