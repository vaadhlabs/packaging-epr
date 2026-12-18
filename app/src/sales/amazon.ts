// Reads Amazon Seller Central's All Orders report (Reports > Fulfillment >
// All Orders, or Order Reports): one row per order item, tab-separated, no
// quoting. Columns are found by name.
//
// Rows count when the order and the item have shipped or are shipping.
// Pending and unshipped items are set aside, since a later report will carry
// them as shipped; cancelled ones are set aside for good.
//
// merchant-order-id is the seller's own number for the order. For a
// multi-channel fulfilment order (a Shopify order that Amazon packed and
// shipped) it is the order's number in the seller's store, so we link the
// row to that Shopify order and count the sale once.

import { parseCsv } from "../csv.ts";
import { columnFinder, countryCode, mergeLine, SetAsideTally, stateCode, type OrderLine, type ParsedSales } from "./common.ts";

const NEEDED: [string, string[]][] = [
  ["amazon-order-id", ["amazon-order-id", "order-id"]],
  ["purchase-date", ["purchase-date"]],
  ["order-status", ["order-status"]],
  ["sku", ["sku"]],
  ["quantity", ["quantity", "quantity-purchased", "quantity-shipped"]],
  ["ship-state", ["ship-state"]],
  ["ship-country", ["ship-country"]],
];

export function parseAmazonOrders(text: string): ParsedSales {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.slice(0, clean.search(/\r?\n|$/));
  const rows = firstLine.includes("\t") ? parseCsv(clean, "\t", false) : parseCsv(clean);
  if (rows.length === 0) throw new Error("The file is empty.");
  const find = columnFinder(rows[0]);
  const missing = NEEDED.filter(([, names]) => find(...names) < 0).map(([n]) => `"${n}"`);
  if (missing.length) {
    throw new Error(
      `This doesn't look like an Amazon All Orders report: it has no ${missing.join(", ")} column. ` +
        "In Seller Central, download it from Reports, Fulfillment, All Orders, as a flat file.",
    );
  }
  const at = {
    id: find("amazon-order-id", "order-id"), merchant: find("merchant-order-id"), date: find("purchase-date"),
    status: find("order-status"), item: find("item-status"), sku: find("sku"), product: find("product-name"),
    qty: find("quantity", "quantity-purchased", "quantity-shipped"), state: find("ship-state"), country: find("ship-country"),
  };

  const tally = new SetAsideTally();
  const merged = new Map<string, OrderLine>();
  let rowsRead = 0;
  for (const r of rows.slice(1)) {
    rowsRead++;
    const cell = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const orderRef = cell(at.id);
    const qty = Number(cell(at.qty));
    const status = `${cell(at.status)} ${cell(at.item)}`.toLowerCase();
    if (!orderRef) { tally.add("Rows with no order number", 0, `row ${rowsRead + 1}`); continue; }
    if (status.includes("cancel")) { tally.add("Cancelled orders", Number.isInteger(qty) ? qty : 0, orderRef); continue; }
    if (!Number.isInteger(qty) || qty <= 0) { tally.add("Rows with no quantity", 0, orderRef); continue; }
    if (/pending|unshipped/.test(status)) { tally.add("Orders not shipped when the report was made (import a later report)", qty, orderRef); continue; }
    const sku = cell(at.sku);
    if (!sku) { tally.add("Items with no SKU", qty, orderRef); continue; }
    if (!cell(at.state) || !cell(at.country)) { tally.add("Orders with no ship-to address in the report", qty, orderRef); continue; }
    const country = countryCode(cell(at.country));
    if (country !== "US") { tally.add("Orders shipped outside the US", qty, orderRef); continue; }
    const orderedOn = /^\d{4}-\d{2}-\d{2}/.exec(cell(at.date))?.[0];
    if (!orderedOn) { tally.add("Orders with a date we can't read", qty, `${orderRef} "${cell(at.date)}"`); continue; }
    const merchant = cell(at.merchant);
    mergeLine(merged, {
      orderRef, sku, state: stateCode(cell(at.state)), country, quantity: qty, orderedOn,
      linkedTo: merchant && merchant !== orderRef ? { source: "shopify", ref: merchant } : null, productName: cell(at.product) || null,
    });
  }
  return { lines: [...merged.values()], rowsRead, setAside: tally.list() };
}
