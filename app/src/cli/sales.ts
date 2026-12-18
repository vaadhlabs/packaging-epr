// Imports a brand's orders: a Shopify orders export, an Amazon All Orders
// report, or a wholesale sheet. It tells which from the columns.
//   docker compose exec -T web npm run sales -- --brand "Brand" --file - < orders_export.csv
//   docker compose exec -T web npm run sales -- --brand "Brand" --file - < amazon-all-orders.txt
//   docker compose exec -T web npm run sales -- --brand "Brand" --file - --source wholesale < wholesale.csv
// Import overlapping files as often as you like: an order line already on
// file from the same source is counted once, and the same order in two
// sources is matched when the estimate runs.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { findBrand } from "../brand-specs.ts";
import { parseShopifyOrders } from "../sales/shopify.ts";
import { parseAmazonOrders } from "../sales/amazon.ts";
import { parseWholesaleOrders } from "../sales/wholesale.ts";
import { importSales, salesEvent } from "../sales/import.ts";
import { commandLineActor, record } from "../audit.ts";
import { detectSource, SOURCE_NAMES, type ParsedSales, type SalesSource } from "../sales/common.ts";

const { values } = parseArgs({ options: { brand: { type: "string" }, file: { type: "string" }, source: { type: "string" }, by: { type: "string" } } });
if (!values.brand || !values.file) {
  console.error('Usage: npm run sales -- --brand "Brand" --file orders.csv [--source shopify|amazon|wholesale]   (--file - reads stdin)');
  process.exit(1);
}

const READERS: Record<SalesSource, (text: string) => ParsedSales> = {
  shopify: parseShopifyOrders,
  amazon: parseAmazonOrders,
  wholesale: parseWholesaleOrders,
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

try {
  const text = readFileSync(values.file === "-" ? 0 : values.file, "utf8");
  if (values.source && !(values.source in READERS)) throw new Error(`--source is shopify, amazon or wholesale, not "${values.source}".`);
  const source = (values.source as SalesSource | undefined) ?? detectSource(text);
  const parsed = READERS[source](text);
  const result = await withTransaction(async (c) => {
    const brand = await findBrand(c, values.brand!);
    const fileName = values.file === "-" ? null : basename(values.file!);
    const r = await importSales(c, brand.id, source, fileName, parsed);
    await record(c, commandLineActor(values.by), salesEvent(brand.id, SOURCE_NAMES[source], fileName, r));
    return { brand, ...r };
  });

  const out = [
    `${result.brand.name}: read ${plural(parsed.rowsRead, "row")} from the ${SOURCE_NAMES[source]} file.`,
    `${plural(result.added, "order line")} added. ${plural(result.alreadyCounted, "order line")} already on file from an earlier ${SOURCE_NAMES[source]} import, so not counted again.`,
  ];
  if (result.linked) out.push(`${plural(result.linked, "order line")} ${result.linked === 1 ? "names" : "name"} the same order in another sales file. The estimate matches them up and counts each order once.`);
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
