// Estimates what a brand owes in each state on a year's sales, and where every
// figure came from.
//   docker compose exec web npm run -s fees -- --brand "Brand"
//   docker compose exec -T web npm run -s fees -- --brand "Brand" --csv > brand-fees.csv
//   ... --year 2026          the sales year (default: the one on the next 31 May report)
//   ... --as-of 2026-12-01   rerun with the rates as they stood on that day
// Each run is saved, and the summary says how it differs from the last one.
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { findBrand } from "../brand-specs.ts";
import { buildEstimate, nextReportDataYear, type Estimate } from "../fees/estimate.ts";
import { STATE_NAMES } from "../fees/rate-data.ts";
import { toCsv } from "../csv.ts";

const { values } = parseArgs({
  options: { brand: { type: "string" }, year: { type: "string" }, "as-of": { type: "string" }, csv: { type: "boolean", default: false } },
});
if (!values.brand) {
  console.error('Usage: npm run -s fees -- --brand "Brand" [--year 2026] [--as-of YYYY-MM-DD] [--csv]');
  process.exit(1);
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number, d = 1) => n.toLocaleString("en-US", { maximumFractionDigits: d });

try {
  const today = new Date();
  const dataYear = values.year ? Number(values.year) : nextReportDataYear(today);
  if (!Number.isInteger(dataYear) || dataYear < 2020 || dataYear > 2100) throw new Error(`"${values.year}" isn't a year.`);
  const asOf = values["as-of"] ?? today.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(`Write --as-of as YYYY-MM-DD, not "${asOf}".`);

  const brand = await findBrand(pool, values.brand);
  const est = await buildEstimate(pool, brand, dataYear, asOf);
  const previous = await pool.query(
    "select created_at, as_of, totals from fee_estimates where brand_id = $1 and data_year = $2 order by created_at desc limit 1",
    [brand.id, dataYear],
  );
  await pool.query(
    "insert into fee_estimates (brand_id, data_year, program_year, rates_year, as_of, totals, lines) values ($1, $2, $3, $4, $5, $6, $7)",
    [brand.id, dataYear, est.programYear, Math.max(...est.states.map((s) => s.ratesYear ?? 0)) || null, asOf,
      JSON.stringify(totals(est)), JSON.stringify(est.states.map((s) => ({ state: s.state, lines: s.lines, gaps: s.gaps })))],
  );

  const summary = summarise(est, previous.rows[0]);
  if (values.csv) {
    process.stdout.write(csv(est));
    console.error(summary);
  } else {
    console.log(summary);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();

function totals(est: Estimate) {
  return Object.fromEntries(est.states.map((s) => [s.state, { perPound: s.perPoundTotal, flat: s.flat?.fee ?? null, pounds: s.pounds, gaps: s.gaps.length }]));
}

function summarise(est: Estimate, prev?: { created_at: Date; as_of: string; totals: Record<string, { perPound: number }> }): string {
  const out = [
    `${est.brand}: packaging fees on ${est.dataYear} sales, rates as they stood on ${est.asOf}.`,
    `${est.dataYear} sales go on the reports due 31 May ${est.dataYear + 1} and set the ${est.programYear} fees.`,
    "",
  ];
  if (est.waitingOn.length) {
    out.push("Still waiting on specs from these suppliers, so what they make is missing from every state below:");
    out.push(...est.waitingOn.map((w) => `  ${w}`), "");
  }
  if (est.salesNotes.length) {
    out.push("Check in the sales files:");
    out.push(...est.salesNotes.map((n) => `  ${n}`), "");
  }
  for (const s of est.states) {
    const name = STATE_NAMES[s.state];
    if (s.lines.length === 0 && s.gaps.length === 0) {
      out.push(`${name}: no sales shipped here in ${est.dataYear}.`, "");
      continue;
    }
    if (s.ratesYear === null) {
      out.push(`${name}: not priced. ${s.ratesNote}`, "");
      continue;
    }
    out.push(`${name}: ${money(s.perPoundTotal)} at per-pound rates, on ${num(s.poundsPriced)} lb of packaging.`);
    const sold = new Map(s.lines.map((l) => [l.sku, l]));
    const once = [...sold.values()].reduce((t, l) => t + l.unitsCountedOnce, 0);
    if (once) out.push(`  ${once.toLocaleString("en-US")} units were in more than one sales file for the same orders, and count once.`);
    if (s.flat) {
      const cheaper = s.flat.fee < s.perPoundTotal ? "less than" : s.flat.fee > s.perPoundTotal ? "more than" : "the same as";
      out.push(`  Or a flat ${money(s.flat.fee)}: ${num(s.flat.tons, 3)} ${s.flat.tonUnit === "metric" ? "metric" : "short"} tons falls in the ${s.flat.tier.minTons} to ${s.flat.tier.maxTons} ton tier. That's ${cheaper} per-pound.`);
      if (s.flatNote) out.push(`  ${s.flatNote}`);
    } else if (s.flatNote) {
      out.push(`  ${s.flatNote}`);
    }
    if (s.ratesNote) out.push(`  ${s.ratesNote}`);
    for (const n of s.sourceNotes) out.push(`  ${n}`);
    const prior = prev?.totals?.[s.state];
    if (prior && prior.perPound !== s.perPoundTotal) {
      out.push(`  The last estimate, on ${prev!.created_at.toISOString().slice(0, 10)}, came to ${money(prior.perPound)}.`);
    }
    if (s.gaps.length) {
      out.push(`  Not in the figure yet (${s.gaps.length}):`);
      out.push(...s.gaps.map((g) => `    ${g}`));
    }
    if (s.possibleDuplicates.length) {
      out.push(`  Maybe counted twice (${s.possibleDuplicates.length}). Settle each with npm run match:`);
      out.push(...s.possibleDuplicates.map((d) => `    ${d}`));
    }
    out.push("");
  }
  out.push("This is our estimate from the brand's sales and its suppliers' specs. CAA's invoice is the amount due.");
  out.push("Every line, with its order count, spec and rate page, is in the CSV: add --csv.");
  return out.join("\n");
}

function csv(est: Estimate): string {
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
