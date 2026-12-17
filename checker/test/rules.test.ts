import { test } from "node:test";
import assert from "node:assert/strict";
import { check, RULES } from "../src/index.ts";
import type { Source } from "../src/types.ts";

function sourcesOf(rule: (typeof RULES)[number]): Source[] {
  return [
    rule.law.source,
    rule.threshold.source,
    ...(rule.claimingExemption ? [rule.claimingExemption.source] : []),
    ...(rule.penalty ? [rule.penalty.source] : []),
    ...rule.exemptions.map((e) => e.source),
    ...rule.dates.map((d) => d.source),
    ...rule.disputes.flatMap((d) => d.positions.map((p) => p.source)),
  ];
}

test("covers California, Colorado and Oregon once each", () => {
  assert.deepEqual(RULES.map((r) => r.code).sort(), ["CA", "CO", "OR"]);
});

test("every claim cites an https source with the date someone read it", () => {
  for (const rule of RULES) {
    for (const src of sourcesOf(rule)) {
      assert.match(src.url, /^https:\/\//, `${rule.code}: ${src.title}`);
      assert.match(src.checkedOn, /^\d{4}-\d{2}-\d{2}$/, `${rule.code}: ${src.title}`);
      assert.ok(src.title.trim().length > 0);
    }
  }
});

test("every dispute shows at least two positions and what to do meanwhile", () => {
  for (const rule of RULES) {
    for (const d of rule.disputes) {
      assert.ok(d.positions.length >= 2, `${rule.code}: ${d.topic}`);
      assert.ok(d.meanwhile.trim().length > 0);
    }
  }
});

test("dates are a day, a month or not set, and exemption ids are unique per state", () => {
  for (const rule of RULES) {
    for (const d of rule.dates) assert.ok(d.date === null || /^\d{4}-\d{2}(-\d{2})?$/.test(d.date), d.what);
    const ids = rule.exemptions.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, rule.code);
  }
});

test("California's sources disagree on its start date and the page says so", () => {
  const ca = RULES.find((r) => r.code === "CA")!;
  assert.ok(ca.disputes.some((d) => /start/.test(d.topic)));
  const or = RULES.find((r) => r.code === "OR")!;
  assert.ok(or.disputes.some((d) => /court/.test(d.topic)));
});

test("a $6.8m brand with $2.1m in California sales is covered by all three", () => {
  const results = check({ salesByState: { CA: 2_100_000, CO: 480_000, OR: 640_000 }, grossRevenueUsd: 6_800_000 }, RULES);
  assert.deepEqual(results.map((r) => [r.state, r.outcome]), [["CA", "applies"], ["CO", "applies"], ["OR", "applies"]]);
});

test("a $5.5m brand is over Oregon's threshold but under Colorado's inflation-adjusted one", () => {
  const results = check({ salesByState: { CA: 900_000, CO: 300_000, OR: 300_000 }, grossRevenueUsd: 5_500_000 }, RULES);
  assert.deepEqual(results.map((r) => [r.state, r.outcome]), [["CA", "exempt"], ["CO", "exempt"], ["OR", "applies"]]);
});
