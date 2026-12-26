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
  dependsOn?: string;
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

// Older queues stored only a target. Associate legacy files with the
// closest preceding change, never every edit of the same piece.
export function dependencies(jobs: Job[]) {
  const changes = new Map<string, string>();
  return jobs.map((j) => {
    if (j.change) changes.set(j.change.id, j.id);
    if (!j.target || j.dependsOn) return j;
    const op = changes.get(j.target);
    return op ? { ...j, dependsOn: op } : j;
  });
}
export function runnable(jobs: Job[], j: Job, now: number) {
  return (
    j.next <= now &&
    (!j.dependsOn || !jobs.some((other) => other.id === j.dependsOn))
  );
}

export function timerForPiece(t: Timer, parent: string) {
  // One active timer per journal. A reset timer can follow a new selection.
  return t.start || t.elapsed ? t : { ...t, parent };
}
export function snooze(due: number, now: number) {
  return new Date(Math.max(due, now) + 3600000).toISOString();
}

export function entitled(plan: Types["Plan"] | undefined, now: number) {
  if (!plan?.pro || !plan.checked || !plan.until) return false;
  const age = now - Date.parse(plan.checked);
  return age >= 0 && age < 86400000 && now < Date.parse(plan.until);
}
export function normalizeWeight(value?: string) {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?)\s*(g|kg|oz|lb)$/i);
  if (!match) return value;
  const unit = match[2].toLowerCase() as "kg" | "g" | "oz" | "lb";
  const grams =
    Number(match[1]) *
    { kg: 1000, g: 1, oz: 28.349523125, lb: 453.59237 }[unit];
  return grams >= 0.05 && grams < 1e7
    ? value + " (≈ " + Number(grams.toFixed(1)) + " g)"
    : value;
}
// Older journals can contain free-form outcomes. Keep the original on the
// record but count each result once, including unclassified observations.
export function outcomeOf(r: Row) {
  return (
    ["Success", "Mixed", "Failure"].find(
      (x) => x.toLowerCase() === r.body.outcome?.trim().toLowerCase(),
    ) || "Unknown"
  );
}
export function history(rows: Row[], filters: Body, days: number, now: number) {
  return rows.filter(
    (r) =>
      ["piece", "test"].includes(r.kind) &&
      Date.parse(r.created) <= now &&
      (!days || Date.parse(r.created) >= now - days * 86400000) &&
      Object.entries(filters).every(([k, v]) => {
        if (!v) return true;
        if (k === "outcome") return outcomeOf(r) === v;
        return r.body[k as keyof Body]
          ?.toLowerCase()
          .includes(v.trim().toLowerCase());
      }),
  );
}
// Only unambiguous adjacent, immutable stage records. No open intervals.
export function intervals(
  rows: Row[],
  matches: Row[],
  from: string,
  to: string,
  now: number,
) {
  const byPiece = new Map<string, Row[]>();
  for (const r of rows)
    if (r.kind === "entry" && r.body.stage) {
      const seq = byPiece.get(r.parent) || [];
      seq.push(r);
      byPiece.set(r.parent, seq);
    }
  const times: number[] = [];
  for (const r of matches) {
    if (
      r.kind !== "piece" ||
      ["Failed", "Abandoned"].includes(r.body.stage || "") ||
      outcomeOf(r) === "Failure"
    )
      continue;
    const events = (byPiece.get(r.id) || []).sort(
      (a, b) => Date.parse(a.created) - Date.parse(b.created),
    );
    const names = events.map((e) => e.body.stage);
    const start = names.indexOf(from),
      end = names.indexOf(to);
    if (
      start < 0 ||
      end !== start + 1 ||
      names.lastIndexOf(from) !== start ||
      names.lastIndexOf(to) !== end ||
      names.some((x) => x === "Failed" || x === "Abandoned")
    )
      continue;
    const a = Date.parse(events[start].created),
      b = Date.parse(events[end].created),
      hours = (b - a) / 3600000;
    if (b <= now && hours >= 1 && hours <= 2160) times.push(hours);
  }
  times.sort((a, b) => a - b);
  const n = times.length;
  return {
    n,
    summary:
      n < 3
        ? ""
        : Math.round(times[0]) +
          "–" +
          Math.round(times[n - 1]) +
          " h · median " +
          Math.round(
            (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
          ) +
          " h",
  };
}
