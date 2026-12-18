import { test } from "node:test";
import assert from "node:assert/strict";
import { supplyCsv, supplyReport } from "../src/reports/supply.ts";
import { parseCsv } from "../src/csv.ts";
import type { Estimate } from "../src/fees/estimate.ts";
import type { FeeLine } from "../src/fees/calc.ts";

const line = (over: Partial<FeeLine>): FeeLine => ({
  sku: "A", product: "A", unitsSold: 100, orderLines: 1, unitsBySource: null, unitsCountedOnce: 0, component: "Jar", componentId: "abc",
  supplier: "S", specFrom: "x", unitsPerSku: 1, componentsShipped: 100, gramsEach: 198, pounds: 43.651, category: "25_G1N",
  categoryName: "Glass - Bottles and Jars w/o plastic component", categoryWhy: "Glass jar", perLb: 0.02, weightFee: 0.87,
  plasticFee: 0, componentFee: 0, fee: 0.87, rateSource: "p. 2", gap: null, ...over,
});

const estimate = (lines: FeeLine[], extra: Partial<Estimate["states"][number]> = {}): Estimate => ({
  brand: "Quill Creek Provisions", dataYear: 2026, programYear: 2028, asOf: "2026-12-17", waitingOn: [], salesNotes: [],
  states: (["CA", "CO", "OR"] as const).map((state) => ({
    state, lines: state === "CA" ? lines : [], pounds: 0, poundsPriced: 0, perPoundTotal: 0, flat: null, flatNote: null,
    gaps: [], skuGaps: [], unknownSkus: [], unpackedSkus: [], ratesYear: 2027, ratesNote: null, sourceNotes: [], possibleDuplicates: [],
    ...(state === "CA" ? extra : {}),
  })),
});

test("lines add up by CAA category, with California's plastic components counted apart", () => {
  const r = supplyReport(estimate([
    line({}),
    line({ sku: "B", pounds: 87.302, componentsShipped: 200, fee: 1.75 }),
    line({ category: "25_P1P", categoryName: "PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)", pounds: 10, componentsShipped: 120, fee: 4.22, componentFee: 0.12 }),
  ]), "CA");
  assert.deepEqual(r.rows.map((x) => [x.code, x.pounds, x.components, x.plasticComponents, x.fee, x.lines]), [
    ["25_G1N", 130.953, 300, 0, 2.62, 2],
    ["25_P1P", 10, 120, 120, 4.22, 1],
  ]);
  assert.equal(r.totals.pounds, 140.953);
  assert.equal(r.totals.fee, 6.84);
  assert.equal(r.reportDue, "2027-05-31");
  assert.deepEqual(r.blockers, []);
});

test("a component that can't be placed stays off the report and blocks it", () => {
  const r = supplyReport(estimate([line({}), line({ category: null, categoryName: null, fee: null, gap: "Pick a category." })], { gaps: ["Label (abc) on A: Pick a category."] }), "CA");
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.blockers, ["Label (abc) on A: Pick a category."]);
});

test("a state with no sales says so instead of reporting zero", () => {
  const r = supplyReport(estimate([line({})]), "OR");
  assert.equal(r.rows.length, 0);
  assert.match(r.blockers[0], /No 2026 sales shipped to Oregon are on file/);
});

test("the file names the producer, year, layout and what's left to settle", () => {
  const csv = parseCsv(supplyCsv(supplyReport(estimate([line({})], { possibleDuplicates: ["X and Y"] }), "CA")));
  assert.deepEqual(csv[0], ["Producer", "Quill Creek Provisions"]);
  assert.ok(csv.some((r) => r[0] === "Layout" && /until CAA's template is matched/.test(r[1])));
  assert.ok(csv.some((r) => r[0] === "CAA category code" && r.includes("Components with plastic")));
  assert.ok(csv.some((r) => r[0] === "Maybe counted twice: X and Y"));
  const co = parseCsv(supplyCsv(supplyReport(estimate([line({})]), "CO")));
  assert.ok(!co.some((r) => r.includes("Components with plastic")), "only California charges by plastic component");
});
