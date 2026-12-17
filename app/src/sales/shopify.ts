// Reads a Shopify orders export (Orders > Export, CSV) into order lines:
// order, SKU, ship-to state, quantity. Columns are found by header name, so
// a reordered or trimmed export still reads.
//
// Shopify fills order-level columns (Created at, Shipping Province, Cancelled
// at) on the first row of each order only; later rows of the same order
// carry the order Name and the line item. We carry the order's values down.
//
// Counting once: the key is order, SKU and ship-to state. Two rows with the
// same key in one file are added together (a SKU listed twice on one order);
// the same key in a later file is skipped by the database, so importing an
// overlapping export never counts a line twice.

import { parseCsv } from "../csv.ts";

export interface OrderLine {
  orderRef: string;
  sku: string;
  state: string;
  country: string;
  quantity: number;
  orderedOn: string;
}

export interface SetAside {
  reason: string;
  rows: number;
  units: number;
  examples: string[];
}

export interface ParsedSales {
  lines: OrderLine[];
  rowsRead: number;
  setAside: SetAside[];
}

const REQUIRED = ["Name", "Created at", "Lineitem quantity", "Lineitem sku", "Shipping Province", "Shipping Country"] as const;

const STATE_NAMES: Record<string, string> = {
  california: "CA", colorado: "CO", oregon: "OR",
};

function stateCode(raw: string): string {
  const v = raw.trim();
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase();
  return STATE_NAMES[v.toLowerCase()] ?? v;
}

function countryCode(raw: string): string {
  const v = raw.trim().toUpperCase();
  return v === "UNITED STATES" || v === "USA" ? "US" : v;
}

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
    name: col("Name"), created: col("Created at"), qty: col("Lineitem quantity"), sku: col("Lineitem sku"),
    province: col("Shipping Province"), country: col("Shipping Country"), cancelled: col("Cancelled at"),
  };

  const set = new Map<string, SetAside>();
  const aside = (reason: string, units: number, example: string) => {
    const s = set.get(reason) ?? { reason, rows: 0, units: 0, examples: [] };
    s.rows++;
    s.units += units;
    if (s.examples.length < 3 && !s.examples.includes(example)) s.examples.push(example);
    set.set(reason, s);
  };

  // Order-level values from the first row of each order.
  const orders = new Map<string, { created: string; province: string; country: string; cancelled: string }>();
  const merged = new Map<string, OrderLine>();
  let rowsRead = 0;

  for (const r of rows.slice(1)) {
    rowsRead++;
    const cell = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const orderRef = cell(at.name);
    if (!orderRef) { aside("Rows with no order number", 0, `row ${rowsRead + 1}`); continue; }
    if (!orders.has(orderRef)) {
      orders.set(orderRef, { created: cell(at.created), province: cell(at.province), country: cell(at.country), cancelled: cell(at.cancelled) });
    }
    const order = orders.get(orderRef)!;
    const qty = Number(cell(at.qty));
    const sku = cell(at.sku);
    if (!Number.isInteger(qty) || qty <= 0) { aside("Rows with no quantity", 0, orderRef); continue; }
    if (order.cancelled) { aside("Cancelled orders", qty, orderRef); continue; }
    if (!sku) { aside("Line items with no SKU (gift cards, custom items)", qty, orderRef); continue; }
    if (!order.country || !order.province) { aside("Orders with no shipping address (local pickup or digital)", qty, orderRef); continue; }
    const country = countryCode(order.country);
    if (country !== "US") { aside("Orders shipped outside the US", qty, orderRef); continue; }
    const orderedOn = /^\d{4}-\d{2}-\d{2}/.exec(order.created)?.[0];
    if (!orderedOn) { aside("Orders with a date we can't read", qty, `${orderRef} "${order.created}"`); continue; }

    const state = stateCode(order.province);
    const key = `${orderRef}\u0000${sku}\u0000${state}`;
    const prior = merged.get(key);
    if (prior) prior.quantity += qty;
    else merged.set(key, { orderRef, sku, state, country, quantity: qty, orderedOn });
  }

  return { lines: [...merged.values()], rowsRead, setAside: [...set.values()] };
}
