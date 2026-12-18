// Settles whether two orders from different sales files are the same order,
// for pairs the files don't link. The estimate lists those pairs under
// "Maybe counted twice"; until you settle one, both orders count.
//   npm run match -- --brand "Brand" --order "Wholesale INV-2051" --with "Shopify #1004" --same --by "Raj" --reason "Same PO, entered in Shopify as a draft"
//   npm run match -- --brand "Brand" --order "Wholesale INV-2051" --with "Shopify #1004" --separate --by "Raj" --reason "Two pallets, two invoices"
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor, record } from "../audit.ts";
import { findBrand } from "../brand-specs.ts";
import { sameRef, SOURCE_NAMES, type SalesSource } from "../sales/common.ts";

const { values } = parseArgs({
  options: {
    brand: { type: "string" }, order: { type: "string" }, with: { type: "string" },
    same: { type: "boolean", default: false }, separate: { type: "boolean", default: false },
    by: { type: "string" }, reason: { type: "string" },
  },
});

const usage = 'Usage: npm run match -- --brand "Brand" --order "Wholesale INV-2051" --with "Shopify #1004" --same|--separate --by "Name" --reason "..."';
if (!values.brand || !values.order || !values.with || values.same === values.separate) {
  console.error(usage);
  process.exit(1);
}

try {
  const out = await withTransaction(async (c) => {
    if (!values.by?.trim() || !values.reason?.trim()) throw new Error("Say who decided with --by, and why with --reason, so the estimate can show it.");
    const brand = await findBrand(c, values.brand!);
    const resolve = async (text: string) => {
      const m = /^\s*(shopify|amazon|wholesale)\s+(.+)$/i.exec(text);
      if (!m) throw new Error(`Name an order as its source and number, like "Shopify #1004", "Amazon 113-1234567-1234567" or "Wholesale INV-2051". "${text}" isn't one.`);
      const source = m[1].toLowerCase() as SalesSource;
      const rows = (await c.query("select distinct order_ref from sales_lines where brand_id = $1 and source = $2", [brand.id, source])).rows;
      const hit = rows.find((r) => sameRef(r.order_ref) === sameRef(m[2]));
      if (!hit) throw new Error(`${brand.name} has no ${SOURCE_NAMES[source]} order ${m[2].trim()} on file.`);
      return { source, ref: hit.order_ref as string };
    };
    const [a, b] = [await resolve(values.order!), await resolve(values.with!)].sort((x, y) => `${x.source} ${x.ref}`.localeCompare(`${y.source} ${y.ref}`));
    if (a.source === b.source) throw new Error("Both orders come from the same source. Orders within one file are never the same order.");
    await c.query(
      `insert into order_matches (brand_id, source_a, ref_a, source_b, ref_b, same, reason, decided_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (brand_id, source_a, ref_a, source_b, ref_b) do update set same = $6, reason = $7, decided_by = $8, decided_at = now()`,
      [brand.id, a.source, a.ref, b.source, b.ref, values.same, values.reason!.trim(), values.by!.trim()],
    );
    const name = (o: { source: SalesSource; ref: string }) => `${SOURCE_NAMES[o.source]} ${o.ref}`;
    await record(c, commandLineActor(values.by), {
      action: values.same ? "orders_matched" : "orders_kept_apart", brandId: brand.id,
      summary: `${name(a)} and ${name(b)} ${values.same ? "are one order" : "are separate orders"}: ${values.reason!.trim()}`,
      details: { a, b, same: values.same },
    });
    return values.same
      ? `${name(a)} and ${name(b)} are now one order for ${brand.name}, counted once at the larger quantity.`
      : `${name(a)} and ${name(b)} are now separate orders for ${brand.name}, both counted, and won't be listed again.`;
  });
  console.log(out);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
