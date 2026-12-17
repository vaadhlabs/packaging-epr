// Writes one brand's packaging as CSV for the spreadsheet: a row per SKU and
// component, plus a row for each SKU with nothing linked and each spec not yet
// on a SKU, so the gaps are in the sheet too.
//   docker compose exec -T web npm run -s export -- --brand "Brand" > brand-packaging.csv
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { findBrand, usableSpecs } from "../brand-specs.ts";
import { toCsv } from "../csv.ts";
import { FORMATS, MATERIALS } from "../shared/spec-options.ts";

const { values } = parseArgs({ options: { brand: { type: "string" } } });
if (!values.brand) { console.error('Usage: npm run -s export -w app -- --brand "Brand" > file.csv'); process.exit(1); }

const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([key]) => key === k)?.[1] ?? k;

try {
  const brand = await findBrand(pool, values.brand);
  const specs = new Map((await usableSpecs(pool, brand.id)).map((s) => [s.id, s]));
  const links = await pool.query(
    `select k.code, k.name, sc.component_id, sc.units_per_sku
       from skus k left join sku_components sc on sc.sku_id = k.id
      where k.brand_id = $1 order by k.code, sc.component_id`,
    [brand.id],
  );

  const rows: (string | number | null)[][] = [[
    "SKU", "Product", "Status", "Component", "Supplier", "Supplier item code", "Kind", "Material",
    "Weight of one (g)", "Units per SKU", "Weight per SKU (g)", "Post-consumer recycled %",
    "Who may use the spec", "Sent by", "Sent on", "Component id",
  ]];
  const spec = (id: string) => specs.get(id);
  const specCells = (s: NonNullable<ReturnType<typeof spec>>, units: number | null) => [
    s.stockItem, s.supplier, s.supplierCode, label(FORMATS, s.format), label(MATERIALS, s.material),
    s.weightGrams, units, units === null ? null : Math.round(s.weightGrams * units * 1000) / 1000, s.recycledPct,
    s.shareScope === "any_buyer" ? "Any brand buying this item" : `${s.askedBy ?? brand.name} only`,
    s.submittedBy, s.submittedAt.toISOString().slice(0, 10), s.shortId,
  ];

  const linked = new Set<string>();
  for (const row of links.rows) {
    const s = row.component_id ? spec(row.component_id) : undefined;
    if (!s) {
      rows.push([row.code, row.name, "No packaging linked yet", ...Array(13).fill(null)]);
      continue;
    }
    linked.add(s.id);
    rows.push([row.code, row.name, "Linked", ...specCells(s, row.units_per_sku)]);
  }
  for (const s of specs.values()) {
    if (!linked.has(s.id) && s.askedBy === brand.name) rows.push([null, null, "Spec not on a SKU yet", ...specCells(s, null)]);
  }
  process.stdout.write(toCsv(rows));
  console.error(`Wrote ${rows.length - 1} ${rows.length === 2 ? "row" : "rows"} for ${brand.name}.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
