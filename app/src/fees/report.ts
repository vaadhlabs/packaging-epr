// The estimate as a spreadsheet, and its totals in the shape we save. Used
// by npm run fees and by the brand screens' download, so both give the same file.
import { toCsv } from "../csv.ts";
import type { Estimate } from "./estimate.ts";
import { STATE_NAMES } from "./rate-data.ts";

export function estimateTotals(est: Estimate) {
  return Object.fromEntries(est.states.map((s) => [s.state, { perPound: s.perPoundTotal, flat: s.flat?.fee ?? null, pounds: s.pounds, gaps: s.gaps.length }]));
}

export function estimateCsv(est: Estimate): string {
  const header = [
    "State", "SKU", "Product", "Units shipped to the state", "Order lines", "Counted from", "Units also in another file (not counted again)",
    "Component", "Component id", "Supplier",
    "Spec sent by", "Components per SKU", "Components shipped", "Grams each", "Pounds",
    "CAA code (California)", "CAA category", "Why this category", "Rate ($/lb)",
    "Weight fee ($)", "California plastic fees ($)", "California per-component fee ($)", "Fee ($)",
    "Rate source", "Not in the figure because", "Check",
  ];
  const rows: (string | number | null)[][] = [header];
  const note = (state: string, gap: string | null, check: string | null) => rows.push([state, ...Array(header.length - 3).fill(null), gap, check]);
  for (const w of est.waitingOn) note("All", `Still waiting on specs from ${w}`, null);
  for (const n of est.salesNotes) note("All", null, n);
  for (const s of est.states) {
    for (const l of s.lines) {
      rows.push([
        STATE_NAMES[s.state], l.sku, l.product, l.unitsSold, l.orderLines, l.unitsBySource, l.unitsCountedOnce,
        l.component, l.componentId, l.supplier,
        l.specFrom, l.unitsPerSku, l.componentsShipped, l.gramsEach, l.pounds,
        l.category, l.categoryName, l.categoryWhy, l.perLb,
        l.weightFee, s.state === "CA" ? l.plasticFee : null, s.state === "CA" ? l.componentFee : null, l.fee,
        l.rateSource, l.gap, null,
      ]);
    }
    for (const g of s.skuGaps) note(STATE_NAMES[s.state], g, null);
    for (const d of s.possibleDuplicates) note(STATE_NAMES[s.state], null, `Maybe counted twice: ${d}`);
  }
  return toCsv(rows);
}
