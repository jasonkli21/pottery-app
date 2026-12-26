import { test } from "node:test";
import { toggleSource, submission } from "../selection.ts";
import assert from "node:assert/strict";
import {
  instant,
  local,
  elapsed,
  blank,
  retry,
  suggested,
  search,
  timerForPiece,
  snooze,
  dependencies,
  runnable,
} from "../model.ts";
process.env.TZ = "America/New_York";
test("DST gap, fold and invalid civil dates", () => {
  assert.equal(instant("2026-03-08 02:30"), "");
  assert.equal(instant("2026-11-01 01:30"), "2026-11-01T05:30:00.000Z");
  assert.equal(instant("2026-02-29 10:00"), "");
  assert.equal(local(new Date("2026-11-01T06:30:00Z")), "2026-11-01 01:30");
});
test("countdown survives restart, pause and backward wall time", () => {
  const timer = { ...blank, duration: 5000, start: 10000, elapsed: 500 };
  assert.equal(elapsed(timer, 8000), 500);
  assert.equal(elapsed(JSON.parse(JSON.stringify(timer)), 18000), 5000);
  assert.equal(elapsed({ ...timer, start: 0 }, 99999), 500);
  assert.equal(elapsed({ ...timer, duration: 0 }, 18000), 8500);
});
test("bound retries and preserve IDs through ambiguous failures", () => {
  let j = { tries: 0, id: "stable", next: 0 };
  for (let i = 1; i <= 6; i++) {
    j = retry(j, 503, "down", 0);
    assert.equal(j.id, "stable");
    assert.equal(j.next, i === 6 ? Number.MAX_SAFE_INTEGER : 2000 * 2 ** i);
  }
  assert.equal(
    retry({ ...j, tries: 0 }, 409, "changed", 0).next,
    Number.MAX_SAFE_INTEGER,
  );
});
test("human stage suggestions respect elapsed time, cover and dismissal", () => {
  const r = {
    kind: "piece",
    since: new Date(0).toISOString(),
    body: { stage: "Forming", technique: "Handbuilt", covered: "yes" },
  };
  assert.equal(suggested(r, 24 * 3600000), false);
  assert.equal(suggested(r, 31 * 3600000), true);
  r.body.dismiss = r.since;
  assert.equal(suggested(r, 31 * 3600000), false);
  assert.equal(
    search(
      { body: { glaze: "Shino", cone: "10", outcome: "Mixed" } },
      "10 shino MIX",
    ),
    true,
  );
});

test("a reset timer follows the selected piece and paused work retains its link", () => {
  const a = { ...blank, parent: "a" };
  assert.equal(timerForPiece(a, "b").parent, "b");
  assert.equal(timerForPiece({ ...a, elapsed: 500 }, "b").parent, "a");
  assert.equal(timerForPiece({ ...a, start: 500 }, "b").parent, "a");
});
test("snooze never moves a future reminder earlier", () => {
  assert.equal(Date.parse(snooze(4000000, 100)), 7600000);
  assert.equal(Date.parse(snooze(0, 100)), 3600100);
});
test("files wait only for their own edit, including legacy queue order", () => {
  const jobs = dependencies([
    { id: "a", change: { id: "pot" } },
    { id: "photo", target: "pot", next: 0 },
    { id: "b", change: { id: "pot" } },
    { id: "clip", target: "pot", next: 0 },
  ]);
  assert.equal(runnable(jobs, jobs[1], 0), false);
  assert.equal(runnable(jobs.slice(1), jobs[1], 0), true);
  assert.equal(runnable(jobs.slice(1), jobs[3], 0), false);
});

test("removing a process step keeps edited public text with the right photo and freezes retries", () => {
  const entry = (id) => ({ id, rev: 2, body: { note: "private" } });
  let change = {
    op: "stable",
    snapshot: { caption: "Process" },
    sources: [{ id: "piece", rev: 1, media: [] }],
  };
  for (const id of ["one", "two", "three"]) {
    change = { ...change, ...toggleSource(change, entry(id)) };
    change = { ...change, ...toggleSource(change, entry(id), id + "-photo") };
  }
  assert.ok(!JSON.stringify(change).includes("private"));
  Object.assign(change.snapshot, {
    step1: "first",
    step2: "second",
    step3: "third",
  });
  change = {
    ...change,
    ...toggleSource(change, entry("two")),
    cover: "three-photo",
  };
  assert.deepEqual(change.snapshot, {
    caption: "Process",
    step1: "first",
    step2: "third",
  });
  assert.deepEqual(change.sources[2].media, ["three-photo"]);
  const sent = submission(
    change,
    [{ id: "standalone" }],
    [{ id: "three-photo" }],
  );
  assert.deepEqual(sent.uploads, ["standalone"]);
  assert.equal(sent.cover, "three-photo");
  assert.deepEqual(submission(sent, [], [undefined], true), sent);
  assert.equal(submission(change, [], [undefined]).cover, undefined);
});
