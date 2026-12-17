import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateState, flatFee, rateInForce, GRAMS_PER_LB, type PackedComponent, type Rate, type Tier } from "../src/fees/calc.ts";
import { nextReportDataYear } from "../src/fees/estimate.ts";

const rate = (over: Partial<Rate>): Rate => ({
  id: "r", state: "CA", key: "P1P", code: "25_P1P", name: "PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)", programYear: 2027,
  perLb: 0.12, reusePerLb: 0.03, ppmfPerLb: 0.26, ppmfPerUnit: 0.001,
  sourceTitle: "2027 California Producer Fees Schedule", sourceUrl: "https://example.org/ca.pdf", sourcePage: 4, readOn: "2026-12-17",
  effectiveFrom: "2026-10-01", effectiveTo: null, ...over,
});

const comp = (over: Partial<PackedComponent>): PackedComponent => ({
  componentId: "c1", shortId: "c1aaaaaa", stockItem: "16 oz PET jar, clear", supplier: "Ridgeline Glass Co.", material: "pet",
  weightGrams: 38.5, unitsPerSku: 1, specFrom: "Luis Ferreira at Ridgeline Glass Co., 2026-12-15",
  placement: { key: "P1P", why: "Clear PET jar or bottle" }, ...over,
});

const orTiers: Tier[] = [
  [1, 2.5, 700], [2.5, 5, 1300], [5, 7.5, 2200], [7.5, 10, 3100],
].map(([minTons, maxTons, fee]) => ({ tonUnit: "metric", minTons, maxTons, fee, condition: null, sourceTitle: "OR", sourceUrl: "u", sourcePage: 4 }));

test("California: a clear PET jar pays the base rate, both plastic fees and the per-component fee", () => {
  // Worked by hand: 1,000 jars x 38.5 g = 38,500 g = 84.878 lb.
  // Base 84.878 x 0.12 = 10.19. Plastic 84.878 x (0.03 + 0.26) = 24.61. Per component 1,000 x 0.001 = 1.00. Total 35.80.
  const est = estimateState("CA", [{ sku: "QC-PB-16", name: "Peanut Butter", units: 1000, orderLines: 12 }],
    new Map([["QC-PB-16", [comp({})]]]), new Map([["P1P", rate({})]]), []);
  const line = est.lines[0];
  assert.equal(line.pounds, 84.878);
  assert.equal(line.weightFee, 10.19);
  assert.equal(line.plasticFee, 24.61);
  assert.equal(line.componentFee, 1);
  assert.equal(line.fee, 35.8);
  assert.equal(est.perPoundTotal, 35.8);
  assert.equal(line.category, "25_P1P");
  assert.match(line.rateSource!, /p\. 4 .*read 2026-12-17/);
  assert.equal(est.gaps.length, 0);
});

test("components per SKU multiply the weight: a trio of jars ships three", () => {
  const est = estimateState("CA", [{ sku: "QC-GIFT-3", name: "Trio", units: 10, orderLines: 1 }],
    new Map([["QC-GIFT-3", [comp({ unitsPerSku: 3, weightGrams: 198, placement: { key: "G1N", why: "Glass jar" } })]]]),
    new Map([["G1N", rate({ key: "G1N", code: "25_G1N", perLb: 0.02, reusePerLb: 0, ppmfPerLb: 0, ppmfPerUnit: 0 })]]), []);
  assert.equal(est.lines[0].componentsShipped, 30);
  assert.equal(est.lines[0].pounds, Math.round((30 * 198 / GRAMS_PER_LB) * 1000) / 1000);
  assert.equal(est.lines[0].fee, Math.round(30 * 198 / GRAMS_PER_LB * 0.02 * 100) / 100);
});

test("Oregon's negative rates come through as a credit", () => {
  const est = estimateState("OR", [{ sku: "CAN", name: "Can", units: 1000, orderLines: 1 }],
    new Map([["CAN", [comp({ material: "aluminum", weightGrams: 453.59237, placement: { key: "aluminum-containers", why: "" } })]]]),
    new Map([["aluminum-containers", rate({ state: "OR", key: "aluminum-containers", code: null, perLb: -0.09, reusePerLb: 0, ppmfPerLb: 0, ppmfPerUnit: 0 })]]), []);
  assert.equal(est.perPoundTotal, -90);
});

test("what can't be priced is named, not dropped", () => {
  const est = estimateState("CO",
    [{ sku: "QC-GR-12", name: "Granola", units: 500, orderLines: 9 }, { sku: "QC-AB-2S", name: null, units: 24, orderLines: 1 }, { sku: "QC-AB-10", name: "Almond", units: 100, orderLines: 3 }],
    new Map([["QC-AB-10", [comp({ placement: { ask: "small", why: "Say whether it is small." } })]]]), new Map(), []);
  assert.equal(est.perPoundTotal, 0);
  assert.equal(est.skuGaps.length, 2);
  assert.equal(est.gaps.length, 3);
  assert.match(est.gaps.join("\n"), /no packaging linked/);
  assert.match(est.gaps.join("\n"), /isn't one of the brand's SKUs/);
  // The unplaced component still weighs something, which counts for the flat tiers.
  assert.ok(est.pounds > 0);
  assert.equal(est.poundsPriced, 0);
});

test("a category with no rate is a gap, not a zero", () => {
  const est = estimateState("CA", [{ sku: "A", name: "A", units: 1, orderLines: 1 }], new Map([["A", [comp({})]]]), new Map(), []);
  assert.equal(est.lines[0].fee, null);
  assert.match(est.gaps[0], /No CA rate for category P1P/);
});

test("flat tiers: boundaries go to the higher tier, except 10 tons, which is still flat", () => {
  const lbs = (tons: number) => (tons * 1_000_000) / GRAMS_PER_LB;
  assert.equal(flatFee(lbs(1), orTiers).flat?.fee, 700);
  assert.equal(flatFee(lbs(2.5), orTiers).flat?.fee, 1300);
  assert.equal(flatFee(lbs(9.999), orTiers).flat?.fee, 3100);
  assert.equal(flatFee(lbs(10), orTiers).flat?.fee, 3100);
  assert.equal(flatFee(lbs(10.001), orTiers).flat, null);
  assert.match(flatFee(lbs(10.001), orTiers).flatNote!, /over the 10-ton limit/);
  assert.equal(flatFee(lbs(0.4), orTiers).flat, null);
  assert.match(flatFee(lbs(0.4), orTiers).flatNote!, /under the smallest flat tier/);
  assert.deepEqual(flatFee(100, []), { flat: null, flatNote: null });
});

test("Colorado's tiers are short tons", () => {
  const co: Tier[] = [{ ...orTiers[0], tonUnit: "short", fee: 900 }];
  // 1 short ton is 2,000 lb.
  assert.equal(flatFee(2000, co).flat?.fee, 900);
  assert.equal(flatFee(1999, co).flat, null);
});

test("the rate in force is the newest one published on or before the day, and a closed row drops out", () => {
  const first = { id: "a", effectiveFrom: "2026-10-01", effectiveTo: "2027-03-01" };
  const revised = { id: "b", effectiveFrom: "2027-03-01", effectiveTo: null };
  assert.equal(rateInForce([first, revised], "2026-12-17")?.id, "a");
  assert.equal(rateInForce([first, revised], "2027-03-01")?.id, "b");
  assert.equal(rateInForce([first, revised], "2026-09-30"), null);
  assert.equal(rateInForce([{ id: "c", effectiveFrom: "2026-10-01", effectiveTo: null }, { id: "d", effectiveFrom: "2026-11-01", effectiveTo: null }], "2026-12-01")?.id, "d");
});

test("the next report covers last year's sales until 31 May, then this year's", () => {
  assert.equal(nextReportDataYear(new Date("2026-12-17T12:00:00Z")), 2026);
  assert.equal(nextReportDataYear(new Date("2027-05-31T12:00:00Z")), 2026);
  assert.equal(nextReportDataYear(new Date("2027-06-01T00:00:01Z")), 2027);
});

test("California plastic fees on a non-plastic item in a 'with plastic' category: base fee only, and the gap is named", () => {
  const board = comp({ material: "paperboard", stockItem: "Gift box with window", weightGrams: 85, placement: { key: "PF10P", why: "Window", decidedBy: "Raj" } });
  const est = estimateState("CA", [{ sku: "G", name: "Gift", units: 1000, orderLines: 1 }], new Map([["G", [board]]]),
    new Map([["PF10P", rate({ key: "PF10P", code: "25_PF10P", perLb: 0.05 })]]), []);
  const l = est.lines[0];
  assert.equal(l.plasticFee, null);
  assert.equal(l.componentFee, null);
  assert.equal(l.fee, Math.round((85_000 / GRAMS_PER_LB) * 0.05 * 100) / 100);
  assert.match(l.gap!, /doesn't say what the plastic weighs/);
  assert.match(l.categoryWhy, /^Picked by Raj/);
  assert.equal(est.gaps.length, 1);
});

test("a laminate pouch in a plastic category pays the plastic fees on its whole weight", () => {
  const pouch = comp({ material: "laminate", weightGrams: 12, placement: { key: "P46P", why: "Laminate pouch" } });
  const est = estimateState("CA", [{ sku: "P", name: "Pouch", units: 100, orderLines: 1 }], new Map([["P", [pouch]]]),
    new Map([["P46P", rate({ key: "P46P", code: "25_P46P", perLb: 0.25 })]]), []);
  assert.equal(est.lines[0].gap, null);
  assert.ok(est.lines[0].plasticFee! > 0);
});
