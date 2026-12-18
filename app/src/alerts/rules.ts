// What needs someone's attention for one brand, worked out from where the
// brand stands right now. No database here: the worker gathers the inputs,
// and opens or closes alerts so that the open ones are exactly this list.
//
// Who each alert is for:
//   brand   the brand's owners get it by email and every member sees it on
//           the screens; our staff see it too
//   staff   only our staff: work that's ours to do (chasing a supplier,
//           placing a component, settling a pair of orders, pricing a
//           brand that just signed up)

import type { Estimate } from "../fees/estimate.ts";
import { STATE_NAMES } from "../fees/rate-data.ts";

export interface AlertCandidate {
  kind: string;
  key: string;
  audience: "brand" | "staff";
  message: string;
}

export interface BrandSituation {
  brand: string;
  today: Date;
  estimate: Pick<Estimate, "dataYear" | "states">;
  overdueRequests: { id: string; supplier: string; items: string[]; days: number }[];
  hasSalesInYear: boolean;
  /** Whether our staff have set the brand's price, which the owner needs before paying the deposit. */
  hasPrice: boolean;
}

/** Days before the 31 May report at which we warn, if the figure still has gaps. */
export const DEADLINE_WARNINGS = [60, 30, 14, 7];
/** From this day of the report year, a brand with no sales for the data year is reminded to upload. Placeholder until we've seen how early brands can export a full year. */
export const SALES_DUE = { month: 1, day: 15 };

const units = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "unit" : "units"}`;

export function alertsFor(s: BrandSituation): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  const year = s.estimate.dataYear;

  for (const r of s.overdueRequests) {
    out.push({
      kind: "spec_overdue", key: r.id, audience: "staff",
      message: `${r.supplier} hasn't sent specs for ${s.brand} in ${r.days} days (${r.items.join("; ")}). Chase them, or find another way to get the figures.`,
    });
  }

  // Components no rule could place, once per component, naming the states.
  const unplaced = new Map<string, { item: string; why: string; states: Set<string> }>();
  for (const st of s.estimate.states) {
    for (const l of st.lines) {
      if (l.categoryName !== null) continue;
      const u = unplaced.get(l.componentId) ?? { item: l.component, why: l.categoryWhy, states: new Set() };
      u.states.add(STATE_NAMES[st.state]);
      unplaced.set(l.componentId, u);
    }
  }
  for (const [id, u] of unplaced) {
    out.push({
      kind: "needs_category", key: id, audience: "staff",
      message: `"${u.item}" (${id}) can't be priced in ${[...u.states].join(", ")} yet. ${u.why} Answer it on ${s.brand}'s Our calls tab.`,
    });
  }

  for (const st of s.estimate.states) {
    for (const d of st.possibleDuplicates) out.push({ kind: "maybe_duplicate", key: `${st.state}:${d.slice(0, 120)}`, audience: "staff", message: `${s.brand}, ${STATE_NAMES[st.state]}: ${d} Settle it on the brand's Our calls tab.` });
  }

  const unknown = new Map<string, number>();
  const unpacked = new Map<string, { name: string; units: number }>();
  for (const st of s.estimate.states) {
    for (const u of st.unknownSkus) unknown.set(u.sku, (unknown.get(u.sku) ?? 0) + u.units);
    for (const u of st.unpackedSkus) unpacked.set(u.sku, { name: u.name, units: (unpacked.get(u.sku)?.units ?? 0) + u.units });
  }
  for (const [sku, n] of unknown) {
    out.push({
      kind: "unknown_sku", key: sku, audience: "brand",
      message: `Your sales files have ${units(n)} of ${sku} shipped to California, Colorado or Oregon, but ${sku} isn't on your product list. Add it on the Packaging tab, or check the SKU in your store.`,
    });
  }
  for (const [sku, u] of unpacked) {
    out.push({
      kind: "unpacked_sku", key: sku, audience: "staff",
      message: `${s.brand} shipped ${units(u.units)} of ${sku} (${u.name}) into the three states with no packaging on file. Ask its suppliers for specs, or link specs we already have.`,
    });
  }

  if (!s.hasPrice) {
    out.push({
      kind: "no_price", key: "quote", audience: "staff",
      message: `${s.brand} has no price set, so its owners can't pay the deposit. Set one on its Billing tab.`,
    });
  }

  const reportYear = year + 1;
  const salesDue = Date.UTC(reportYear, SALES_DUE.month - 1, SALES_DUE.day);
  if (!s.hasSalesInYear && s.today.getTime() >= salesDue) {
    out.push({
      kind: "no_sales", key: String(year), audience: "brand",
      message: `We don't have any ${year} sales for ${s.brand} yet, and the report on them is due 31 May ${reportYear}. Upload a year of orders from each place you sell, on the Sales files tab.`,
    });
  }

  // Calendar days, so the count is the same all day long.
  const todayUtc = Date.UTC(s.today.getUTCFullYear(), s.today.getUTCMonth(), s.today.getUTCDate());
  const daysLeft = Math.round((Date.UTC(reportYear, 4, 31) - todayUtc) / 86_400_000);
  const gaps = s.estimate.states.reduce((n, st) => n + st.gaps.length + st.possibleDuplicates.length, 0) + (s.hasSalesInYear ? 0 : 1);
  const warning = DEADLINE_WARNINGS.filter((w) => daysLeft >= 0 && daysLeft <= w).sort((a, b) => a - b)[0];
  if (warning !== undefined && gaps > 0) {
    out.push({
      kind: "deadline", key: `${reportYear}:${warning}`, audience: "brand",
      message: `${daysLeft === 0 ? "The 31 May report is due today" : `${daysLeft === 1 ? "1 day" : `${daysLeft} days`} to the 31 May report`}, and the figure for ${s.brand} still has ${gaps === 1 ? "1 thing" : `${gaps} things`} missing or unsettled. The estimate page lists them.`,
    });
  }
  return out;
}
