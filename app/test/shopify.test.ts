import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseShopifyOrders } from "../src/sales/shopify.ts";

const HEAD = "Name,Created at,Lineitem quantity,Lineitem sku,Shipping Province,Shipping Country,Cancelled at";

test("order-level columns on the first row carry down to the order's other lines", () => {
  const p = parseShopifyOrders([
    HEAD,
    "#1001,2026-03-04 10:22:11 -0800,2,QC-AB-10,OR,US,",
    "#1001,,1,QC-PB-16,,,",
  ].join("\n"));
  assert.deepEqual(p.lines.map((l) => [l.orderRef, l.sku, l.state, l.quantity, l.orderedOn]), [
    ["#1001", "QC-AB-10", "OR", 2, "2026-03-04"],
    ["#1001", "QC-PB-16", "OR", 1, "2026-03-04"],
  ]);
});

test("a SKU listed twice on one order is one line with both quantities", () => {
  const p = parseShopifyOrders([HEAD, "#7,2026-10-10 09:00:00 -0800,1,A,CA,US,", "#7,,2,A,,,"].join("\n"));
  assert.equal(p.lines.length, 1);
  assert.equal(p.lines[0].quantity, 3);
});

test("cancelled, foreign, pickup and SKU-less lines are set aside and counted", () => {
  const p = parseShopifyOrders([
    HEAD,
    "#1,2026-01-01 09:00:00 -0800,2,A,CA,US,2026-01-02 09:00:00 -0800",
    "#2,2026-01-01 09:00:00 -0800,3,A,BC,CA,",
    "#3,2026-01-01 09:00:00 -0800,1,A,,,",
    "#4,2026-01-01 09:00:00 -0800,1,,CO,US,",
    "#5,2026-01-01 09:00:00 -0800,4,A,Colorado,United States,",
  ].join("\n"));
  assert.deepEqual(p.lines.map((l) => [l.orderRef, l.state, l.country]), [["#5", "CO", "US"]]);
  const reasons = Object.fromEntries(p.setAside.map((s) => [s.reason, s.units]));
  assert.equal(reasons["Cancelled orders"], 2);
  assert.equal(reasons["Orders shipped outside the US"], 3);
  assert.equal(reasons["Orders with no shipping address (local pickup or digital)"], 1);
  assert.equal(reasons["Line items with no SKU (gift cards, custom items)"], 1);
});

test("a file that isn't an orders export says what's missing", () => {
  assert.throws(() => parseShopifyOrders("Handle,Title,Variant SKU\nx,y,z"), /no "Name", "Created at"/);
});

test("the sample export reads with every awkward row set aside", () => {
  const p = parseShopifyOrders(readFileSync(new URL("../sample/quill-creek-shopify-orders.csv", import.meta.url), "utf8"));
  const reasons = p.setAside.map((s) => s.reason).sort();
  assert.deepEqual(reasons, [
    "Cancelled orders",
    "Line items with no SKU (gift cards, custom items)",
    "Orders shipped outside the US",
    "Orders with no shipping address (local pickup or digital)",
  ]);
  assert.ok(p.lines.some((l) => l.orderedOn.startsWith("2025")), "2025 orders are kept; the estimate picks the year");
  assert.ok(p.lines.some((l) => l.sku === "QC-AB-2S"), "an unknown SKU is kept so the estimate can name it");
});
