import type { components } from "./contract";
export type Types = components["schemas"];
export type Row = Types["Record"];
export type Body = Types["Body"];
export type Change = Types["Change"];
export type Asset = Types["Asset"];
export type Draft = {
  id: string;
  kind: Row["kind"];
  parent: string;
  body: Body;
  rev: number;
  files: Asset[];
};
export type Job = {
  id: string;
  change?: Change;
  target?: string;
  file?: Asset;
  tries: number;
  next: number;
  error?: string;
};
export const stages = [
  "Forming",
  "Leather-hard check",
  "Trimming",
  "Drying",
  "Bone-dry check",
  "Bisque",
  "Glazing",
  "Glaze firing",
  "Complete",
  "Failed",
  "Abandoned",
];
export const zone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export function suggested(r: Row, now: number) {
  const b = r.body;
  if (
    r.kind !== "piece" ||
    b.archive === "yes" ||
    b.dismiss === r.since ||
    !stages.slice(0, 4).includes(b.stage!)
  )
    return false;
  return (
    now - Date.parse(r.since) >=
    3600000 *
      ((b.technique === "Handbuilt" ? 18 : 12) + (b.covered === "yes" ? 12 : 0))
  );
}
export function search(r: Row, query: string) {
  const text = Object.values(r.body).join(" ").toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((w) => text.includes(w));
}
export function retry(j: Job, code: number, error: string, now: number): Job {
  const tries = j.tries + 1;
  return {
    ...j,
    error,
    tries,
    next:
      tries >= 6 || [403, 404, 409, 413, 422, 429, 507].includes(code)
        ? Number.MAX_SAFE_INTEGER
        : now + 2000 * 2 ** tries,
  };
}
export type Timer = {
  label: string;
  parent: string;
  duration: number;
  elapsed: number;
  start: number;
};
export const blank: Timer = {
  label: "Studio timer",
  parent: "",
  duration: 0,
  elapsed: 0,
  start: 0,
};
export function elapsed(t: Timer, now: number) {
  return Math.min(
    t.duration || Number.MAX_SAFE_INTEGER,
    t.elapsed + (t.start ? Math.max(0, now - t.start) : 0),
  );
}
export function instant(s: string) {
  if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d$/.test(s)) return "";
  const date = new Date(s.replace(" ", "T"));
  return local(date) === s.replace("T", " ") ? date.toISOString() : "";
}
export function local(d: Date) {
  return isNaN(+d)
    ? ""
    : new Date(+d - d.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
        .replace("T", " ");
}
