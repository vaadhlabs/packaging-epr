import { test } from "node:test";
import assert from "node:assert/strict";
import { alertsFor, type BrandSituation } from "../src/alerts/rules.ts";
import { alertDigest } from "../src/mail/messages.ts";
import type { StateEstimate, FeeLine } from "../src/fees/calc.ts";

const state = (over: Partial<StateEstimate & { possibleDuplicates: string[] }>) => ({
  state: "CA" as const, lines: [] as FeeLine[], pounds: 0, poundsPriced: 0, perPoundTotal: 0, flat: null, flatNote: null,
  gaps: [], skuGaps: [], unknownSkus: [], unpackedSkus: [], ratesYear: 2027, ratesNote: null, sourceNotes: [], possibleDuplicates: [], ...over,
});
const line = (over: Partial<FeeLine>): FeeLine => ({
  sku: "A", product: "A", unitsSold: 1, orderLines: 1, unitsBySource: null, unitsCountedOnce: 0, component: "Label", componentId: "abc12345",
  supplier: "S", specFrom: "x", unitsPerSku: 1, componentsShipped: 1, gramsEach: 1, pounds: 0, category: null, categoryName: null,
  categoryWhy: "Pick a category.", perLb: null, weightFee: null, plasticFee: null, componentFee: null, fee: null, rateSource: null, gap: "Pick a category.", ...over,
});
const situation = (over: Partial<BrandSituation>): BrandSituation => ({
  brand: "Quill Creek Provisions", today: new Date("2026-12-17T12:00:00Z"),
  estimate: { dataYear: 2026, states: [state({})] }, overdueRequests: [], hasSalesInYear: true, hasPrice: true, ...over,
});
const kinds = (s: BrandSituation) => alertsFor(s).map((a) => `${a.kind}:${a.audience}`).sort();

test("a brand with nothing wrong has no alerts", () => {
  assert.deepEqual(alertsFor(situation({})), []);
});

test("an overdue supplier is ours to chase", () => {
  const a = alertsFor(situation({ overdueRequests: [{ id: "r1", supplier: "Brightprint Labels", items: ["Front labels"], days: 25 }] }));
  assert.equal(a.length, 1);
  assert.equal(a[0].audience, "staff");
  assert.match(a[0].message, /Brightprint Labels hasn't sent specs for Quill Creek Provisions in 25 days/);
});

test("a component no rule can place is one alert, naming every state it blocks", () => {
  const s = situation({ estimate: { dataYear: 2026, states: [state({ lines: [line({})] }), state({ state: "OR", lines: [line({})] })] } });
  const a = alertsFor(s).filter((x) => x.kind === "needs_category");
  assert.equal(a.length, 1);
  assert.match(a[0].message, /California, Oregon/);
});

test("an unlisted SKU is the brand's to explain; a SKU with no packaging is ours to chase", () => {
  const s = situation({ estimate: { dataYear: 2026, states: [state({ unknownSkus: [{ sku: "QC-AB-2S", units: 24 }], unpackedSkus: [{ sku: "QC-GR-12", name: "Granola", units: 30 }] })] } });
  assert.deepEqual(kinds(s), ["unknown_sku:brand", "unpacked_sku:staff"]);
});

test("a brand with no price is ours to price, and the alert goes once there is one", () => {
  const a = alertsFor(situation({ hasPrice: false }));
  assert.deepEqual(a.map((x) => [x.kind, x.audience]), [["no_price", "staff"]]);
  assert.match(a[0].message, /can't pay the deposit\. Set one on its Billing tab/);
  assert.deepEqual(alertsFor(situation({ hasPrice: true })), []);
});

test("no sales for the year: nothing in December, a reminder from 15 January", () => {
  const dec = situation({ hasSalesInYear: false, today: new Date("2026-12-17T12:00:00Z") });
  const jan = situation({ hasSalesInYear: false, today: new Date("2027-01-15T12:00:00Z") });
  assert.deepEqual(kinds(dec), []);
  assert.deepEqual(kinds(jan), ["no_sales:brand"]);
  assert.match(alertsFor(jan)[0].message, /due 31 May 2027/);
});

test("the deadline warning steps up at 60, 30, 14 and 7 days, only while something's missing", () => {
  const gap = [state({ gaps: ["x"] })];
  const at = (iso: string) => alertsFor(situation({ today: new Date(iso), estimate: { dataYear: 2026, states: gap } })).find((a) => a.kind === "deadline");
  assert.equal(at("2027-03-31T12:00:00Z"), undefined);
  assert.equal(at("2027-04-01T12:00:00Z")!.key, "2027:60");
  assert.equal(at("2027-05-01T12:00:00Z")!.key, "2027:30");
  assert.equal(at("2027-05-24T12:00:00Z")!.key, "2027:7");
  assert.equal(at("2027-05-24T23:59:00Z")!.key, "2027:7", "the same all day");
  assert.match(at("2027-05-31T08:00:00Z")!.message, /^The 31 May report is due today, and/);
  assert.equal(at("2027-06-01T08:00:00Z"), undefined);
  assert.match(at("2027-05-30T12:00:00Z")!.message, /^1 day to the 31 May report, and the figure for Quill Creek Provisions/);
  const clean = alertsFor(situation({ today: new Date("2027-05-24T12:00:00Z"), estimate: { dataYear: 2026, states: [state({})] } }));
  assert.equal(clean.length, 0);
});

test("one digest email per person, grouped by brand", () => {
  const one = alertDigest("dana@quillcreek.example", [{ brand: "Quill Creek Provisions", message: "A" }, { brand: "Quill Creek Provisions", message: "B" }], "http://x/app");
  assert.equal(one.subject, "2 things need attention for Quill Creek Provisions");
  const many = alertDigest("staff@example.test", [{ brand: "A Co", message: "a" }, { brand: "B Co", message: "b" }], "http://x/app");
  assert.equal(many.subject, "2 things need attention across 2 brands");
  assert.match(many.text, /^A Co\n\n- a\n\nB Co\n\n- b/);
});
