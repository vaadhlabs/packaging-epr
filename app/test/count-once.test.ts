import { test } from "node:test";
import assert from "node:assert/strict";
import { countOnce, type StoredLine } from "../src/sales/count-once.ts";

const line = (over: Partial<StoredLine>): StoredLine => ({
  source: "shopify", ref: "#1001", sku: "QC-AB-10", state: "CA", quantity: 240, orderedOn: "2026-06-17", linkedTo: null, ...over,
});
const total = (r: ReturnType<typeof countOnce>) => r.sales.reduce((t, s) => t + s.units, 0);

test("an order no other file names counts in full", () => {
  const r = countOnce([line({}), line({ source: "amazon", ref: "113-1", quantity: 2 })]);
  assert.equal(total(r), 242);
  assert.equal(r.notes.length, 0);
});

test("a wholesale row naming its Shopify order counts once, at the larger quantity, and says so", () => {
  const r = countOnce([line({}), line({ source: "wholesale", ref: "INV-2041", quantity: 228, linkedTo: { source: "shopify", ref: "1001" } })]);
  assert.equal(total(r), 240);
  assert.equal(r.sales.length, 1);
  assert.deepEqual(r.sales[0].orders.sort(), ["Shopify #1001", "Wholesale INV-2041"]);
  assert.equal(r.sales[0].countedFrom, "shopify");
  assert.deepEqual(r.sales[0].alsoIn, [{ source: "wholesale", units: 228 }]);
  assert.match(r.notes[0], /240 in Shopify, 228 in Wholesale\. We count 240/);
});

test("Amazon's merchant-order-id links a multi-channel order to Shopify, whichever file arrives first", () => {
  const a = line({ source: "amazon", ref: "113-7", quantity: 2, linkedTo: { source: "shopify", ref: "1045" } });
  const s = line({ ref: "#1045", quantity: 2 });
  assert.equal(total(countOnce([a, s])), 2);
  assert.equal(total(countOnce([s, a])), 2);
});

test("a link to an order we have no file for counts on its own and is named", () => {
  const r = countOnce([line({ source: "amazon", ref: "113-9", quantity: 2, linkedTo: { source: "shopify", ref: "9999" } })]);
  assert.equal(total(r), 2);
  assert.match(r.notes[0], /1 Amazon order names an order we have no import for.*113-9 \(names Shopify 9999\)/);
});

test("a linked order keeps its other SKUs and states apart", () => {
  const r = countOnce([
    line({ ref: "#1", sku: "A", quantity: 1 }), line({ ref: "#1", sku: "B", quantity: 2 }),
    line({ source: "amazon", ref: "113-1", sku: "A", quantity: 1, linkedTo: { source: "shopify", ref: "#1" } }),
  ]);
  assert.deepEqual(r.sales.map((s) => [s.sku, s.units]).sort(), [["A", 1], ["B", 2]]);
});

test("one order shipped to different states in different files counts in each and is flagged", () => {
  const r = countOnce([line({ ref: "#5", state: "OR" }), line({ source: "wholesale", ref: "INV-5", state: "CA", linkedTo: { source: "shopify", ref: "#5" } })]);
  assert.equal(total(r), 480);
  assert.match(r.notes.join(), /different states \(OR, CA\)/);
});

test("an unlinked wholesale order that looks like a store order is listed, and both count", () => {
  const ws = line({ source: "wholesale", ref: "INV-2044", orderedOn: "2026-03-07" });
  const r = countOnce([line({ ref: "#1004", orderedOn: "2026-03-05" }), ws]);
  assert.equal(total(r), 480);
  assert.equal(r.possible.length, 1);
  assert.equal(r.possible[0].daysApart, 2);
  // Further apart than a week, or a different quantity: not listed.
  assert.equal(countOnce([line({ ref: "#1004", orderedOn: "2026-03-05" }), { ...ws, orderedOn: "2026-03-20" }]).possible.length, 0);
  assert.equal(countOnce([line({ ref: "#1004" }), { ...ws, orderedOn: "2026-06-17", quantity: 241 }]).possible.length, 0);
});

test("a person's call settles a pair either way", () => {
  const lines = [line({ ref: "#1004", orderedOn: "2026-03-05" }), line({ source: "wholesale", ref: "INV-2044", orderedOn: "2026-03-07" })];
  const pair = { a: { source: "shopify" as const, ref: "#1004" }, b: { source: "wholesale" as const, ref: "INV-2044" }, by: "Raj", reason: "x" };
  const same = countOnce(lines, [{ ...pair, same: true }]);
  assert.equal(total(same), 240);
  assert.equal(same.possible.length, 0);
  const apart = countOnce(lines, [{ ...pair, same: false }]);
  assert.equal(total(apart), 480);
  assert.equal(apart.possible.length, 0);
});

test("one-unit store orders never pair with each other", () => {
  const r = countOnce([line({ quantity: 1 }), line({ source: "amazon", ref: "113-1", quantity: 1 })]);
  assert.equal(r.possible.length, 0);
});

test("most Amazon lines having a same-day Shopify twin means the store imports Amazon orders", () => {
  const lines: StoredLine[] = [];
  for (let i = 0; i < 25; i++) {
    const d = `2026-04-${String(i + 1).padStart(2, "0")}`;
    lines.push(line({ source: "amazon", ref: `113-${i}`, quantity: 1, orderedOn: d }), line({ ref: `#${i}`, quantity: 1, orderedOn: d }));
  }
  const r = countOnce(lines);
  assert.equal(total(r), 50, "still counted twice: only a person can say they're the same");
  assert.match(r.notes.join(), /25 of 25 Amazon order lines have a Shopify order on the same day/);
});

test("one Shopify order that Amazon shipped as two Amazon orders counts once", () => {
  const r = countOnce([
    line({ ref: "#1045", sku: "A", quantity: 1 }), line({ ref: "#1045", sku: "B", quantity: 2 }),
    line({ source: "amazon", ref: "113-1", sku: "A", quantity: 1, linkedTo: { source: "shopify", ref: "1045" } }),
    line({ source: "amazon", ref: "113-2", sku: "B", quantity: 2, linkedTo: { source: "shopify", ref: "1045" } }),
  ]);
  assert.deepEqual(r.sales.map((s) => [s.sku, s.units]).sort(), [["A", 1], ["B", 2]]);
  assert.equal(r.sales[0].orders.length, 3);
});
