// Writes one state's supply report for a brand, the same file the Reports
// tab downloads.
//   docker compose exec -T web npm run -s report -- --brand "Brand" --state CA > brand-ca-supply.csv
//   ... --year 2026    the sales year (default: the one on the next 31 May report)
// What's still to settle goes to the terminal as well as into the file.
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { findBrand } from "../brand-specs.ts";
import { buildEstimate, nextReportDataYear } from "../fees/estimate.ts";
import { STATES, STATE_NAMES, type State } from "../fees/rate-data.ts";
import { supplyCsv, supplyReport } from "../reports/supply.ts";
import { commandLineActor, record } from "../audit.ts";

const { values } = parseArgs({ options: { brand: { type: "string" }, state: { type: "string" }, year: { type: "string" }, by: { type: "string" } } });
const state = values.state?.toUpperCase() as State;
if (!values.brand || !STATES.includes(state)) {
  console.error('Usage: npm run -s report -- --brand "Brand" --state CA|CO|OR [--year 2026] > file.csv');
  process.exit(1);
}

try {
  const brand = await findBrand(pool, values.brand);
  const today = new Date();
  const year = values.year ? Number(values.year) : nextReportDataYear(today);
  const report = supplyReport(await buildEstimate(pool, brand, year, today.toISOString().slice(0, 10)), state);
  process.stdout.write(supplyCsv(report));
  await record(pool, commandLineActor(values.by), {
    action: "report_downloaded", brandId: brand.id,
    summary: `Wrote the ${STATE_NAMES[state]} supply report for ${year}: ${report.totals.pounds} lb, ${report.blockers.length} things still to settle`,
  });
  console.error(
    report.blockers.length === 0
      ? `${STATE_NAMES[state]}: nothing left to settle. ${report.totals.pounds} lb in ${report.rows.length} categories.`
      : `${STATE_NAMES[state]}: ${report.blockers.length} things to settle first:\n${report.blockers.map((b) => `  ${b}`).join("\n")}`,
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
