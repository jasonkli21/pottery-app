import { test } from "node:test";
import assert from "node:assert/strict";
import { intervals, history, normalizeWeight, entitled } from "../model.ts";
const start = Date.parse("2026-03-08T00:00:00-08:00"),
  now = start + 100 * 86400000;
const at = (h) => new Date(start + h * 3600000).toISOString();
test("stage samples use confirmed elapsed instants and exclude ambiguous paths", () => {
  const rows = [];
  for (const [id, h] of [4, 14, 7, 0, 2300, 10, 12, 13, 15].entries()) {
    rows.push({
      id,
      kind: "piece",
      body: {
        stage: id === 5 ? "Failed" : "Trimming",
        archive: id === 2 ? "yes" : "no",
      },
    });
    const add = (stage, h) =>
      rows.push({ kind: "entry", parent: id, created: at(h), body: { stage } });
    add("Forming", 0);
    if (id === 6) add("Drying", 1);
    if (id === 7) add("Trimming", 2);
    if (id !== 8) add("Trimming", h);
  }
  const stat = (r) => intervals(r, r, "Forming", "Trimming", now);
  assert.equal(stat(rows.slice(0, 6)).summary, "");
  assert.deepEqual(stat(rows.reverse()), {
    n: 3,
    summary: "4–14 h · median 7 h",
  });
  assert.equal(stat([]).n, 0);
});
test("owner catalog filters, missing observations, explicit units and stale plan", () => {
  const r = {
    kind: "test",
    created: at(2300),
    body: { glaze: "Blue → Ash", clay: "Red" },
  };
  assert.deepEqual(
    history([r], { outcome: "Unknown", glaze: "ash", clay: "red" }, 30, now),
    [r],
  );
  assert.deepEqual(history([r], { technique: "wheel" }, 0, now), []);
  assert.deepEqual(history([r], {}, 1, now), []);
  assert.equal(normalizeWeight("2 lb"), "2 lb (≈ 907.2 g)");
  assert.equal(normalizeWeight("2"), "2");
  assert.equal(normalizeWeight("0.001 g"), "0.001 g");
  const legacy = { ...r, body: { outcome: " failure " } };
  const other = { ...r, body: { outcome: "uncategorized" } };
  assert.deepEqual(history([legacy, other], { outcome: "Unknown" }, 0, now), [
    other,
  ]);
  assert.deepEqual(history([legacy, other], { outcome: "Failure" }, 0, now), [
    legacy,
  ]);
  const p = { pro: true, checked: at(0), until: at(48) };
  assert.ok(entitled(p, start));
  assert.ok(!entitled(p, start + 86400000));
  assert.ok(!entitled({ ...p, until: at(0) }, start));
});
