import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAmazonOrders } from "../src/sales/amazon.ts";
import { parseWholesaleOrders, readDate } from "../src/sales/wholesale.ts";
import { parseShopifyOrders } from "../src/sales/shopify.ts";
import { detectSource, stateCode } from "../src/sales/common.ts";

const sample = (name: string) => readFileSync(new URL(`../sample/${name}`, import.meta.url), "utf8");
const AMZ = ["amazon-order-id", "merchant-order-id", "purchase-date", "order-status", "sales-channel", "product-name", "sku", "item-status", "quantity", "ship-state", "ship-country"];
const tsv = (...rows: string[][]) => [AMZ, ...rows].map((r) => r.join("\t")).join("\n");

test("Amazon: shipped rows count, a stray quote in a product name doesn't break the row", () => {
  const p = parseAmazonOrders(tsv(["113-1", "", "2026-03-04T18:00:00+00:00", "Shipped", "Amazon.com", 'Jar, 10" tall', "QC-AB-10", "Shipped", "2", "California", "US"]));
  assert.deepEqual(p.lines.map((l) => [l.orderRef, l.sku, l.state, l.quantity, l.orderedOn, l.linkedTo]), [["113-1", "QC-AB-10", "CA", 2, "2026-03-04", null]]);
});

test("Amazon: merchant-order-id links to Shopify; cancelled, pending and foreign rows are set aside", () => {
  const p = parseAmazonOrders(tsv(
    ["113-2", "1045", "2026-03-04T18:00:00+00:00", "Shipped", "Non-Amazon", "x", "QC-PB-16", "Shipped", "1", "OR", "US"],
    ["113-3", "", "2026-03-04T18:00:00+00:00", "Cancelled", "Amazon.com", "x", "QC-PB-16", "Cancelled", "0", "OR", "US"],
    ["113-4", "", "2026-03-04T18:00:00+00:00", "Pending", "Amazon.com", "x", "QC-PB-16", "Unshipped", "3", "OR", "US"],
    ["113-5", "", "2026-03-04T18:00:00+00:00", "Shipped", "Amazon.ca", "x", "QC-PB-16", "Shipped", "2", "BC", "CA"],
  ));
  assert.deepEqual(p.lines.map((l) => l.linkedTo), [{ source: "shopify", ref: "1045" }]);
  assert.deepEqual(p.setAside.map((s) => s.reason).sort(), [
    "Cancelled orders", "Orders not shipped when the report was made (import a later report)", "Orders shipped outside the US",
  ]);
});

test("Amazon: a file that isn't the report says which columns are missing", () => {
  assert.throws(() => parseAmazonOrders("order\tsku\n1\tA"), /no "amazon-order-id", "purchase-date"/);
});

test("wholesale: column names as people write them, cases times units per case, US dates", () => {
  const p = parseWholesaleOrders([
    "Invoice,Ship date,Ship To State,sku,Qty,Units per case,Shopify order",
    "INV-1,3/4/2026,Colorado,QC-PB-16,40,12,",
    "INV-2,2026-05-01,OR,QC-AB-10,\"1,200\",,#1001",
  ].join("\n"));
  assert.deepEqual(p.lines.map((l) => [l.orderRef, l.state, l.quantity, l.orderedOn, l.linkedTo?.ref ?? null]), [
    ["INV-1", "CO", 480, "2026-03-04", null],
    ["INV-2", "OR", 1200, "2026-05-01", "#1001"],
  ]);
});

test("wholesale: a missing column is named, a bad date is set aside", () => {
  assert.throws(() => parseWholesaleOrders("Invoice,SKU,Quantity\nI,A,1"), /needs a "Date", "Ship-to state" column/);
  const p = parseWholesaleOrders("Invoice,Date,State,SKU,Quantity\nI-1,4 March,CA,A,10");
  assert.equal(p.lines.length, 0);
  assert.equal(p.setAside[0].units, 10);
  assert.equal(readDate("13/1/2026"), null);
  assert.equal(readDate("1/13/26"), "2026-01-13");
});

test("Shopify: an Amazon order number in the notes or tags links the order", () => {
  const p = parseShopifyOrders([
    "Name,Created at,Lineitem quantity,Lineitem sku,Shipping Province,Shipping Country,Cancelled at,Tags",
    "#1,2026-03-04 10:00:00 -0800,1,A,CA,US,,\"Amazon, 113-1234567-7654321\"",
  ].join("\n"));
  assert.deepEqual(p.lines[0].linkedTo, { source: "amazon", ref: "113-1234567-7654321" });
});

test("the kind of file is told from its columns", () => {
  assert.equal(detectSource(sample("quill-creek-shopify-orders.csv")), "shopify");
  assert.equal(detectSource(sample("quill-creek-amazon-all-orders.txt")), "amazon");
  assert.equal(detectSource(sample("quill-creek-wholesale.csv")), "wholesale");
  assert.equal(stateCode("OREGON"), "OR");
  assert.equal(stateCode("Co"), "CO");
  assert.equal(stateCode("new york"), "NY");
});

test("the sample files read, with their links", () => {
  const amazon = parseAmazonOrders(sample("quill-creek-amazon-all-orders.txt"));
  assert.ok(amazon.lines.filter((l) => l.linkedTo).length >= 10);
  const wholesale = parseWholesaleOrders(sample("quill-creek-wholesale.csv"));
  assert.equal(wholesale.setAside.length, 0);
  assert.ok(wholesale.lines.some((l) => l.quantity === 480 && l.orderRef === "INV-2094"), "40 cases of 12");
});
