// Reads a brand's wholesale orders from a spreadsheet saved as CSV. There is
// no standard export, so the columns are found by the names people use:
//
//   Order number (or Invoice, Invoice number, Order, PO)   required
//   Date (or Ship date, Invoice date, Order date)          required, 2026-03-04 or 3/4/2026
//   Ship-to state (or Ship to state, State)                required
//   SKU                                                    required
//   Quantity (or Units, Qty)                               required, in units unless the next column is there
//   Units per case                                         optional: Quantity is then cases
//   Country                                                optional, US if empty
//   Shopify order                                          optional: the same order's number in Shopify
//
// Fill "Shopify order" for wholesale orders also entered in Shopify (as a
// draft order, say), so they count once. app/sample/wholesale-template.csv has
// the columns.
//
// Ship-to state is where the brand shipped the goods: a retailer's store or
// warehouse. A distributor that ships on into other states is a question for
// counsel, not for this file.

import { parseCsv } from "../csv.ts";
import { columnFinder, countryCode, mergeLine, SetAsideTally, stateCode, type OrderLine, type ParsedSales } from "./common.ts";

const COLUMNS = {
  order: ["Order number", "Invoice number", "Invoice", "Order", "PO", "PO number"],
  date: ["Date", "Ship date", "Invoice date", "Order date"],
  state: ["Ship-to state", "Ship to state", "State"],
  sku: ["SKU"],
  qty: ["Quantity", "Units", "Qty"],
};

/** 2026-03-04, 3/4/2026 or 3/4/26 (month first, as US sheets write it) to 2026-03-04. */
export function readDate(raw: string): string | null {
  const v = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(v);
  if (!us) return null;
  const [m, d] = [Number(us[1]), Number(us[2])];
  const y = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseWholesaleOrders(text: string): ParsedSales {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  if (rows.length === 0) throw new Error("The file is empty.");
  const find = columnFinder(rows[0]);
  const at = {
    order: find(...COLUMNS.order), date: find(...COLUMNS.date), state: find(...COLUMNS.state), sku: find(...COLUMNS.sku),
    qty: find(...COLUMNS.qty), perCase: find("Units per case", "Case pack", "Pack size"), country: find("Country", "Ship-to country"),
    shopify: find("Shopify order", "Shopify order number"), product: find("Product", "Product name", "Description", "Item"),
  };
  const missing = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((k) => at[k] < 0).map((k) => `"${COLUMNS[k][0]}"`);
  if (missing.length) {
    throw new Error(
      `The wholesale file needs a ${missing.join(", ")} column. ` +
        "The columns are listed at the top of app/src/sales/wholesale.ts, and app/sample/wholesale-template.csv has them ready to fill in.",
    );
  }

  const tally = new SetAsideTally();
  const merged = new Map<string, OrderLine>();
  let rowsRead = 0;
  for (const r of rows.slice(1)) {
    rowsRead++;
    const cell = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const orderRef = cell(at.order);
    const raw = Number(cell(at.qty).replace(/,/g, ""));
    const perCase = at.perCase >= 0 && cell(at.perCase) ? Number(cell(at.perCase).replace(/,/g, "")) : 1;
    if (!orderRef) { tally.add("Rows with no order or invoice number", 0, `row ${rowsRead + 1}`); continue; }
    if (!Number.isInteger(raw) || raw <= 0) { tally.add("Rows with no quantity", 0, orderRef); continue; }
    if (!Number.isInteger(perCase) || perCase <= 0) { tally.add("Rows with a units-per-case we can't read", raw, orderRef); continue; }
    const qty = raw * perCase;
    const sku = cell(at.sku);
    if (!sku) { tally.add("Rows with no SKU", qty, orderRef); continue; }
    if (!cell(at.state)) { tally.add("Rows with no ship-to state", qty, orderRef); continue; }
    const country = cell(at.country) ? countryCode(cell(at.country)) : "US";
    if (country !== "US") { tally.add("Orders shipped outside the US", qty, orderRef); continue; }
    const orderedOn = readDate(cell(at.date));
    if (!orderedOn) { tally.add("Rows with a date we can't read (use 2026-03-04 or 3/4/2026)", qty, `${orderRef} "${cell(at.date)}"`); continue; }
    const shopify = cell(at.shopify);
    mergeLine(merged, {
      orderRef, sku, state: stateCode(cell(at.state)), country, quantity: qty, orderedOn,
      linkedTo: shopify ? { source: "shopify", ref: shopify } : null, productName: cell(at.product) || null,
    });
  }
  return { lines: [...merged.values()], rowsRead, setAside: tally.list() };
}
