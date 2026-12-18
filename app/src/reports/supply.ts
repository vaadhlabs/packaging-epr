// The supply report for one state: a brand's packaging for the data year,
// summed by CAA reporting category, which is what CAA's annual supply
// report asks for.
//
// The layout here is ours, not CAA's. Its upload template sits behind the
// producer portal, which we haven't seen yet. REPORT_LAYOUT names this
// version; when we have the template, change the columns in supplyCsv to
// match it and bump the version. The figures underneath don't change.

import { toCsv } from "../csv.ts";
import type { Estimate } from "../fees/estimate.ts";
import { GRAMS_PER_LB } from "../fees/calc.ts";
import { STATE_NAMES, type State } from "../fees/rate-data.ts";

export const REPORT_LAYOUT = "working file v1, our own columns until CAA's template is matched";

export interface CategoryRow {
  code: string | null;
  name: string;
  pounds: number;
  kilograms: number;
  components: number;
  /** California only: components in a "with plastic component" category, for the per-component fee. */
  plasticComponents: number;
  fee: number;
  lines: number;
}

export interface SupplyReport {
  brand: string;
  state: State;
  dataYear: number;
  reportDue: string;
  ratesYear: number | null;
  rows: CategoryRow[];
  totals: { pounds: number; kilograms: number; components: number; fee: number };
  /** What has to be settled before the report can be sent. Empty means ready for a person's check. */
  blockers: string[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function supplyReport(est: Estimate, state: State): SupplyReport {
  const s = est.states.find((x) => x.state === state)!;
  const byCategory = new Map<string, CategoryRow>();
  for (const l of s.lines) {
    if (l.categoryName === null) continue;
    const key = l.category ?? l.categoryName;
    const row = byCategory.get(key) ?? { code: l.category, name: l.categoryName, pounds: 0, kilograms: 0, components: 0, plasticComponents: 0, fee: 0, lines: 0 };
    row.pounds += l.pounds;
    row.components += l.componentsShipped;
    if (state === "CA" && (l.componentFee ?? 0) > 0) row.plasticComponents += l.componentsShipped;
    row.fee += l.fee ?? 0;
    row.lines += 1;
    byCategory.set(key, row);
  }
  const rows = [...byCategory.values()]
    .map((r) => ({ ...r, pounds: r3(r.pounds), kilograms: r3((r.pounds * GRAMS_PER_LB) / 1000), fee: r2(r.fee) }))
    .sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));

  const blockers: string[] = [];
  if (s.ratesYear === null) blockers.push(`We hold no ${STATE_NAMES[state]} rates yet.`);
  if (s.lines.length === 0 && s.gaps.length === 0) blockers.push(`No ${est.dataYear} sales shipped to ${STATE_NAMES[state]} are on file. If there were some, upload the sales files.`);
  for (const g of s.gaps) blockers.push(g);
  for (const d of s.possibleDuplicates) blockers.push(`Maybe counted twice: ${d}`);
  for (const w of est.waitingOn) blockers.push(`Still waiting on specs from ${w}`);

  return {
    brand: est.brand, state, dataYear: est.dataYear, reportDue: `${est.dataYear + 1}-05-31`, ratesYear: s.ratesYear, rows,
    totals: {
      pounds: r3(rows.reduce((t, r) => t + r.pounds, 0)),
      kilograms: r3(rows.reduce((t, r) => t + r.kilograms, 0)),
      components: rows.reduce((t, r) => t + r.components, 0),
      fee: r2(rows.reduce((t, r) => t + r.fee, 0)),
    },
    blockers,
  };
}

export function supplyCsv(r: SupplyReport): string {
  const state = STATE_NAMES[r.state];
  const head: (string | number | null)[][] = [
    ["Producer", r.brand],
    ["State", state],
    ["Data year", r.dataYear],
    ["Report due", r.reportDue],
    ["Layout", REPORT_LAYOUT],
    ["Fee column", r.ratesYear === null ? "No rates held" : `Our estimate at CAA's ${r.ratesYear} rates. CAA's invoice is the amount due.`],
    ["Still to settle", r.blockers.length === 0 ? "Nothing" : r.blockers.length],
    [],
    ["CAA category code", "CAA category", "Weight (lb)", "Weight (kg)", "Components", ...(r.state === "CA" ? ["Components with plastic"] : []), "Estimated fee ($)", "Lines in the working file"],
  ];
  const body = r.rows.map((x) => [x.code, x.name, x.pounds, x.kilograms, x.components, ...(r.state === "CA" ? [x.plasticComponents] : []), x.fee, x.lines]);
  const total = ["", "Total", r.totals.pounds, r.totals.kilograms, r.totals.components, ...(r.state === "CA" ? [r.rows.reduce((t, x) => t + x.plasticComponents, 0)] : []), r.totals.fee, ""];
  const blockers = r.blockers.length ? [[], ["Still to settle before sending"], ...r.blockers.map((b) => [b])] : [];
  return toCsv([...head, ...body, total, ...blockers]);
}
