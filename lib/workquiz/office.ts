export type Rules = {
  opens: string;
  closes: string;
  weekdays: boolean;
  holidays: string[];
  ties: "manual" | "random" | "sudden";
};
export type Office = {
  revision: number;
  name: string;
  rules: Rules;
  photoLimit: number;
  directory: { name: string; group: string; away: boolean }[];
  budget: number;
  usage: number;
  usageMonth: string;
};
export const standard: Rules = {
  opens: "06:00",
  closes: "20:00",
  weekdays: false,
  holidays: [],
  ties: "manual",
};
export const defaults: Office = {
  revision: 0,
  name: "Bored@Work",
  rules: standard,
  photoLimit: 20,
  directory: [],
  budget: 3,
  usage: 0,
  usageMonth: "",
};
export function isDay(s: string) {
  return (
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export function validRules(r: Rules) {
  return (
    r &&
    [r.opens, r.closes].every((t) => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)) &&
    r.opens < r.closes &&
    typeof r.weekdays === "boolean" &&
    Array.isArray(r.holidays) &&
    r.holidays.length <= 120 &&
    r.holidays.every(isDay) &&
    ["manual", "random", "sudden"].includes(r.ties)
  );
}
export function validOffice(o: Office) {
  return (
    o &&
    typeof o.name === "string" &&
    !!o.name.trim() &&
    o.name.length <= 50 &&
    validRules(o.rules) &&
    Array.isArray(o.directory) &&
    o.directory.length <= 500 &&
    o.directory.every(
      (p) =>
        p &&
        typeof p.name === "string" &&
        p.name.trim() &&
        p.name.length <= 80 &&
        typeof p.group === "string" &&
        p.group.length <= 60 &&
        typeof p.away === "boolean",
    ) &&
    new Set(o.directory.map((p) => p.name.trim().toLowerCase())).size === o.directory.length &&
    Number.isSafeInteger(o.photoLimit) &&
    o.photoLimit >= 0 &&
    [o.budget, o.usage].every((n) => Number.isFinite(n) && n >= 0) &&
    typeof o.usageMonth === "string" &&
    (!o.usageMonth || /^\d{4}-(0[1-9]|1[0-2])$/.test(o.usageMonth))
  );
}
const local = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function officeDay(time: Date | string = new Date()) {
  return local.format(new Date(time)).slice(0, 10);
}
export function nextDay(day: string) {
  return new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
}
function instant(day: string, time: string) {
  const target = day + " " + time;
  for (const offset of ["-04:00", "-05:00"]) {
    const date = new Date(day + "T" + time + offset);
    if (local.format(date) === target) return date.toISOString();
  }
  throw new Error("Choose a time outside the daylight saving change.");
}
export function calendar(day: string, r: Rules, count: number) {
  if (!isDay(day) || !validRules(r)) throw new Error("Check the date, office closures and voting hours.");
  const rows = [];
  while (rows.length < count) {
    if (!r.holidays.includes(day) && (!r.weekdays || ![0, 6].includes(new Date(day).getUTCDay()))) {
      rows.push({ startsAt: instant(day, r.opens), endsAt: instant(day, r.closes) });
    }
    day = nextDay(day);
  }
  return rows;
}
