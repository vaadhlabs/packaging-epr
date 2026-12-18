// Says which brand products a packaging component goes on, and how many of it.
//   npm run link -w app -- --brand "Brand" --component 1a2b3c4d --sku QC-AB-10 [--sku QC-AB-16] [--units 2]
//   npm run link -w app -- --brand "Brand" --component 1a2b3c4d --sku QC-AB-10 --remove
// Take the component's short id from `npm run specs`. A spec the supplier shared
// only with another brand can't be linked: ask the supplier for one instead.
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor } from "../audit.ts";
import { findBrand } from "../brand-specs.ts";
import { linkSpec, unlinkSpec } from "../packaging/actions.ts";

const { values } = parseArgs({
  options: {
    brand: { type: "string" },
    component: { type: "string" },
    sku: { type: "string", multiple: true },
    units: { type: "string", default: "1" },
    remove: { type: "boolean", default: false },
    by: { type: "string" },
  },
});

const units = Number(values.units);
if (!values.brand || !values.component || !values.sku?.length || !Number.isInteger(units) || units < 1) {
  console.error('Usage: npm run link -w app -- --brand "Brand" --component <short id> --sku CODE [--sku CODE ...] [--units N] [--remove]');
  process.exit(1);
}

try {
  const lines = await withTransaction(async (c) => {
    const brand = await findBrand(c, values.brand!);
    const prefix = values.component!.trim().toLowerCase();
    const all = await c.query("select id from components where id::text like $1 || '%'", [prefix]);
    if (all.rowCount === 0) throw new Error(`No component's id starts with "${prefix}". Run npm run specs to see the ids.`);
    if (all.rowCount! > 1) throw new Error(`More than one component's id starts with "${prefix}". Give more of the id.`);
    const id = all.rows[0].id;
    const actor = commandLineActor(values.by);
    if (!values.remove) return linkSpec(c, actor, brand.id, id, values.sku!, units);
    const out: string[] = [];
    for (const code of values.sku!) out.push(await unlinkSpec(c, actor, brand.id, id, code));
    return out;
  });
  console.log(lines.join("\n"));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
