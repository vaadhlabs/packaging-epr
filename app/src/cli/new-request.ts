// Creates a spec request and prints the link to send the supplier.
//   npm run request -w app -- --brand "Quill Creek Provisions" --supplier "Coastal Closures" \
//     --email orders@coastalclosures.example --item "63 mm metal lug lid" --item "70 mm PP lid" [--note "..."]
// The brand must already exist. The supplier is added if it's new.
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor } from "../audit.ts";
import { findBrand } from "../brand-specs.ts";
import { requestSpecs } from "../packaging/actions.ts";

const { values } = parseArgs({
  options: {
    brand: { type: "string" },
    supplier: { type: "string" },
    email: { type: "string" },
    item: { type: "string", multiple: true },
    note: { type: "string" },
    by: { type: "string" },
  },
});

if (!values.brand || !values.supplier || !values.item?.length) {
  console.error('Usage: npm run request -w app -- --brand "Brand" --supplier "Supplier" [--email a@b.com] --item "What they supply" [--item ...] [--note "..."]');
  process.exit(1);
}

const base = (process.env.PUBLIC_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

const made = await withTransaction(async (c) => {
  const brand = await findBrand(c, values.brand!);
  return requestSpecs(c, commandLineActor(values.by), brand.id, { supplier: values.supplier, email: values.email ?? "", items: values.item, note: values.note }, base);
}).catch((err) => {
  console.error(err.message);
  process.exit(1);
});

console.log(`Send ${made.supplier} this link:\n${made.link}\n(The brand's Packaging tab can email it to them instead.)`);
await pool.end();
