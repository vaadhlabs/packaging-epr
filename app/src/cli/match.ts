// Settles whether two orders from different sales files are the same order,
// for pairs the files don't link. The estimate lists those pairs under
// "Maybe counted twice"; until you settle one, both orders count.
//   npm run match -- --brand "Brand" --order "Wholesale INV-2051" --with "Shopify #1004" --same --by "Raj" --reason "Same PO, entered in Shopify as a draft"
//   npm run match -- --brand "Brand" --order "Wholesale INV-2051" --with "Shopify #1004" --separate --by "Raj" --reason "Two pallets, two invoices"
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor } from "../audit.ts";
import { decideMatch, readOrderName } from "../packaging/decisions.ts";
import { findBrand } from "../brand-specs.ts";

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
    const brand = await findBrand(c, values.brand!);
    return decideMatch(c, commandLineActor(values.by), values.by ?? "", brand.id, readOrderName(values.order!), readOrderName(values.with!), values.same, values.reason ?? "");
  });
  console.log(out);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
