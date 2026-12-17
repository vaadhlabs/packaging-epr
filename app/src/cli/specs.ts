// Lists the supplier specs a brand may use, with the short id `npm run link` takes.
//   npm run specs -w app -- --brand "Brand"
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { findBrand, usableSpecs } from "../brand-specs.ts";
import { FORMATS, MATERIALS } from "../shared/spec-options.ts";

const { values } = parseArgs({ options: { brand: { type: "string" } } });
if (!values.brand) { console.error('Usage: npm run specs -w app -- --brand "Brand"'); process.exit(1); }

try {
  const brand = await findBrand(pool, values.brand);
  const specs = await usableSpecs(pool, brand.id);
  if (!specs.length) console.log(`No specs for ${brand.name} yet. Suppliers' answers show up here once they send the form.`);
  const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([key]) => key === k)?.[1] ?? k;
  for (const s of specs) {
    const from = s.askedBy === brand.name ? "asked by this brand" : `shared by ${s.supplier} from a request by ${s.askedBy ?? "another brand"}`;
    console.log(
      `${s.shortId}  ${s.supplier}: ${s.stockItem}${s.supplierCode ? ` (${s.supplierCode})` : ""}\n` +
        `          ${label(FORMATS, s.format)}, ${label(MATERIALS, s.material)}, ${s.weightGrams} g, ${s.recycledPct}% recycled. ` +
        `Sent by ${s.submittedBy} on ${s.submittedAt.toISOString().slice(0, 10)}, ${from}.\n` +
        `          On SKUs: ${s.skus.length ? s.skus.join(", ") : "none yet"}`,
    );
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
