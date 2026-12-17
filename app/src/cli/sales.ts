// Imports a brand's Shopify orders export.
//   docker compose exec -T web npm run sales -- --brand "Brand" --file - < orders_export.csv
// Import overlapping exports as often as you like: an order line already on
// file (same order, SKU and ship-to state) is counted once.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { findBrand } from "../brand-specs.ts";
import { parseShopifyOrders } from "../sales/shopify.ts";
import { importSales } from "../sales/import.ts";

const { values } = parseArgs({ options: { brand: { type: "string" }, file: { type: "string" } } });
if (!values.brand || !values.file) {
  console.error('Usage: npm run sales -- --brand "Brand" --file orders_export.csv   (or --file - to read stdin)');
  process.exit(1);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

try {
  const text = readFileSync(values.file === "-" ? 0 : values.file, "utf8");
  const parsed = parseShopifyOrders(text);
  const result = await withTransaction(async (c) => {
    const brand = await findBrand(c, values.brand!);
    return { brand, ...(await importSales(c, brand.id, "shopify", values.file === "-" ? null : basename(values.file!), parsed)) };
  });

  const out = [
    `${result.brand.name}: read ${plural(parsed.rowsRead, "row")} from the Shopify export.`,
    `${plural(result.added, "order line")} added. ${plural(result.alreadyCounted, "order line")} already on file from an earlier import, so not counted again.`,
  ];
  for (const s of result.setAside) {
    out.push(`Left out: ${s.reason}, ${plural(s.rows, "row")}${s.units ? `, ${plural(s.units, "unit")}` : ""} (for example ${s.examples.join(", ")}).`);
  }
  if (result.changedSinceFirstImport.length) {
    out.push(`These order lines have a different quantity from the first import. We kept the first figure; check whether the order was edited:`);
    out.push(...result.changedSinceFirstImport.map((l) => `  ${l}`));
  }
  if (result.unknownSkus.length) {
    out.push(`These SKUs aren't on the brand's list, so the estimate can't price them: ${result.unknownSkus.join(", ")}. Add them with npm run brand.`);
  }
  console.log(out.join("\n"));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
