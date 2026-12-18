// Says which brand products a packaging component goes on, and how many of it.
//   npm run link -w app -- --brand "Brand" --component 1a2b3c4d --sku QC-AB-10 [--sku QC-AB-16] [--units 2]
//   npm run link -w app -- --brand "Brand" --component 1a2b3c4d --sku QC-AB-10 --remove
// Take the component's short id from `npm run specs`. A spec the supplier shared
// only with another brand can't be linked: ask the supplier for one instead.
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor, record } from "../audit.ts";
import { findBrand, usableSpecs } from "../brand-specs.ts";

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
    const all = await c.query(
      `select c.id, c.stock_item, c.share_scope, s.name as supplier, b.name as asked_by
         from components c join suppliers s on s.id = c.supplier_id
         left join spec_requests r on r.id = c.request_id left join brands b on b.id = r.brand_id
        where c.id::text like $1 || '%'`,
      [prefix],
    );
    if (all.rowCount === 0) throw new Error(`No component's id starts with "${prefix}". Run npm run specs to see the ids.`);
    if (all.rowCount! > 1) throw new Error(`More than one component's id starts with "${prefix}". Give more of the id.`);
    const comp = all.rows[0];
    const usable = (await usableSpecs(c, brand.id)).some((s) => s.id === comp.id);
    if (!usable) {
      throw new Error(
        comp.share_scope === "requesting_brand"
          ? `${comp.supplier} shared "${comp.stock_item}" with ${comp.asked_by} only. Send ${comp.supplier} a request for ${brand.name} instead.`
          : `${brand.name} hasn't asked ${comp.supplier} for anything, so we can't tell it buys "${comp.stock_item}" from them. Send them a request first.`,
      );
    }
    const out: string[] = [];
    for (const code of values.sku!) {
      const sku = await c.query("select id, name from skus where brand_id = $1 and code = $2", [brand.id, code]);
      if (!sku.rowCount) throw new Error(`${brand.name} has no SKU ${code}. Add it with npm run brand.`);
      if (values.remove) {
        const r = await c.query("delete from sku_components where sku_id = $1 and component_id = $2", [sku.rows[0].id, comp.id]);
        out.push(r.rowCount ? `Took "${comp.stock_item}" off ${code}.` : `"${comp.stock_item}" wasn't on ${code}.`);
        if (r.rowCount) {
          await record(c, commandLineActor(values.by), {
            action: "packaging_unlinked", brandId: brand.id, summary: `Took "${comp.stock_item}" (${comp.supplier}) off ${code}`,
            details: { componentId: comp.id, sku: code },
          });
        }
      } else {
        await c.query(
          `insert into sku_components (sku_id, component_id, units_per_sku) values ($1, $2, $3)
           on conflict (sku_id, component_id) do update set units_per_sku = excluded.units_per_sku`,
          [sku.rows[0].id, comp.id, units],
        );
        out.push(`${code} (${sku.rows[0].name}) now uses ${units} x "${comp.stock_item}", supplied by ${comp.supplier}`);
        await record(c, commandLineActor(values.by), {
          action: "packaging_linked", brandId: brand.id, summary: `${code} now uses ${units} x "${comp.stock_item}" (${comp.supplier})`,
          details: { componentId: comp.id, sku: code, units },
        });
      }
    }
    return out;
  });
  console.log(lines.join("\n"));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
