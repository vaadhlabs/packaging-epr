// Reads a Shopify orders export (Orders > Export, CSV) into order lines:
// order, SKU, ship-to state, quantity. Columns are found by header name, so
// a reordered or trimmed export still reads.
//
// Shopify fills order-level columns (Created at, Shipping Province, Cancelled
// at) on the first row of each order only; later rows of the same order
// carry the order Name and the line item. We carry the order's values down.
//
// Within a file, a SKU listed twice on one order is one line with both
// quantities. Across files and sources, counting once is count-once.ts's job.
//
// An Amazon order number (three, seven and seven digits) in the order's
// Notes, Note Attributes or Tags links it to that Amazon order: apps that
// pull Amazon orders into Shopify write it there, so the same sale isn't
// counted from both exports.

import { parseCsv } from "../csv.ts";
import { countryCode, mergeLine, SetAsideTally, stateCode, type OrderLine, type ParsedSales } from "./common.ts";

export type { OrderLine, ParsedSales, SetAside } from "./common.ts";

const REQUIRED = ["Name", "Created at", "Lineitem quantity", "Lineitem sku", "Shipping Province", "Shipping Country"] as const;
const AMAZON_ORDER_ID = /\b\d{3}-\d{7}-\d{7}\b/;

export function parseShopifyOrders(text: string): ParsedSales {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  if (rows.length === 0) throw new Error("The file is empty.");
  const header = rows[0].map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  const missing = REQUIRED.filter((n) => col(n) < 0);
  if (missing.length) {
    throw new Error(
      `This doesn't look like a Shopify orders export: it has no ${missing.map((m) => `"${m}"`).join(", ")} column. ` +
        "Export from Orders in Shopify admin, choosing CSV for Excel or plain CSV.",
    );
  }
  const at = {
    name: col("Name"), created: col("Created at"), qty: col("Lineitem quantity"), sku: col("Lineitem sku"), product: col("Lineitem name"),
    province: col("Shipping Province"), country: col("Shipping Country"), cancelled: col("Cancelled at"),
    notes: col("Notes"), attributes: col("Note Attributes"), tags: col("Tags"),
  };

  const tally = new SetAsideTally();
  const orders = new Map<string, { created: string; province: string; country: string; cancelled: string; amazon: string | null }>();
  const merged = new Map<string, OrderLine>();
  let rowsRead = 0;

  for (const r of rows.slice(1)) {
    rowsRead++;
    const cell = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const orderRef = cell(at.name);
    if (!orderRef) { tally.add("Rows with no order number", 0, `row ${rowsRead + 1}`); continue; }
    if (!orders.has(orderRef)) {
      const amazon = AMAZON_ORDER_ID.exec([cell(at.notes), cell(at.attributes), cell(at.tags)].join(" "))?.[0] ?? null;
      orders.set(orderRef, { created: cell(at.created), province: cell(at.province), country: cell(at.country), cancelled: cell(at.cancelled), amazon });
    }
    const order = orders.get(orderRef)!;
    const qty = Number(cell(at.qty));
    const sku = cell(at.sku);
    if (!Number.isInteger(qty) || qty <= 0) { tally.add("Rows with no quantity", 0, orderRef); continue; }
    if (order.cancelled) { tally.add("Cancelled orders", qty, orderRef); continue; }
    if (!sku) { tally.add("Line items with no SKU (gift cards, custom items)", qty, orderRef); continue; }
    if (!order.country || !order.province) { tally.add("Orders with no shipping address (local pickup or digital)", qty, orderRef); continue; }
    const country = countryCode(order.country);
    if (country !== "US") { tally.add("Orders shipped outside the US", qty, orderRef); continue; }
    const orderedOn = /^\d{4}-\d{2}-\d{2}/.exec(order.created)?.[0];
    if (!orderedOn) { tally.add("Orders with a date we can't read", qty, `${orderRef} "${order.created}"`); continue; }

    mergeLine(merged, {
      orderRef, sku, state: stateCode(order.province), country, quantity: qty, orderedOn,
      linkedTo: order.amazon ? { source: "amazon", ref: order.amazon } : null, productName: cell(at.product) || null,
    });
  }

  return { lines: [...merged.values()], rowsRead, setAside: tally.list() };
}
