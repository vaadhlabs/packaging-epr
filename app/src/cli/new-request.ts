// Creates a spec request and prints the link to send the supplier.
//   npm run request -w app -- --brand "Quill Creek Provisions" --supplier "Coastal Closures" \
//     --email orders@coastalclosures.example --item "63 mm metal lug lid" --item "70 mm PP lid" [--note "..."]
// The brand must already exist. The supplier is added if it's new.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor, record } from "../audit.ts";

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

const link = await withTransaction(async (c) => {
  const brand = await c.query("select id from brands where name = $1", [values.brand]);
  if (!brand.rowCount) {
    const known = (await c.query("select name from brands order by name")).rows.map((r) => r.name);
    throw new Error(`No brand called "${values.brand}". Brands on file: ${known.join(", ") || "none yet"}.`);
  }
  const supplier = await c.query(
    `insert into suppliers (name, contact_email) values ($1, $2)
     on conflict (name) do update set contact_email = coalesce(excluded.contact_email, suppliers.contact_email)
     returning id`,
    [values.supplier, values.email ?? null],
  );
  const token = randomBytes(18).toString("base64url");
  await c.query(
    "insert into spec_requests (token, brand_id, supplier_id, items, note) values ($1, $2, $3, $4, $5)",
    [token, brand.rows[0].id, supplier.rows[0].id, values.item, values.note ?? null],
  );
  await record(c, commandLineActor(values.by), {
    action: "spec_requested", brandId: brand.rows[0].id,
    summary: `Asked ${values.supplier} for specs: ${values.item!.join("; ")}`,
    details: { supplier: values.supplier, items: values.item },
  });
  return `${base}/spec/${token}`;
}).catch((err) => {
  console.error(err.message);
  process.exit(1);
});

console.log(`Send ${values.supplier} this link:\n${link}`);
await pool.end();
