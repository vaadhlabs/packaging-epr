// Seeds one made-up brand, its suppliers and a few spec requests so the spec
// form has something to show on a fresh install. Runs once: if the brand is
// already there it leaves everything alone, including anything you entered.
// Don't run this on a hosted copy: the open request below has a fixed link.
import { pool, withTransaction } from "./db.ts";

const BRAND = "Quill Creek Provisions";
const SAMPLE_TOKEN = "sample-quill-creek-closures";

const exists = await pool.query("select 1 from brands where name = $1", [BRAND]);
if (exists.rowCount) {
  console.log(`seed: ${BRAND} is already there, nothing to do`);
  await pool.end();
  process.exit(0);
}

await withTransaction(async (c) => {
  const one = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0].id as string;

  const brand = await one(
    "insert into brands (name, contact_name, contact_email) values ($1, $2, $3) returning id",
    [BRAND, "Dana Ortiz", "dana@quillcreek.example"],
  );

  const supplier = async (name: string, email: string) =>
    one(
      `insert into suppliers (name, contact_email) values ($1, $2)
       on conflict (name) do update set contact_email = excluded.contact_email returning id`,
      [name, email],
    );
  const glass = await supplier("Ridgeline Glass Co.", "specs@ridgelineglass.example");
  const closures = await supplier("Coastal Closures", "orders@coastalclosures.example");
  const labels = await supplier("Brightprint Labels", "hello@brightprint.example");
  const pouches = await supplier("Westbend Flexibles", "quality@westbend.example");

  const sku = (code: string, name: string) =>
    one("insert into skus (brand_id, code, name) values ($1, $2, $3) returning id", [brand, code, name]);
  const almond = await sku("QC-AB-10", "Almond Butter, 10 oz jar");
  const peanut = await sku("QC-PB-16", "Peanut Butter, 16 oz jar");
  await sku("QC-GR-12", "Maple Pecan Granola, 12 oz pouch");
  await sku("QC-GIFT-3", "Nut Butter Trio gift box");

  const request = (supplierId: string, token: string, items: string[], daysAgo: number, answered: boolean) =>
    one(
      `insert into spec_requests (token, brand_id, supplier_id, items, sent_at, answered_at)
       values ($1, $2, $3, $4, now() - make_interval(days => $5), case when $6 then now() - interval '2 days' end)
       returning id`,
      [token, brand, supplierId, items, daysAgo, answered],
    );

  // Ridgeline answered last week.
  const glassReq = await request(glass, "sample-quill-creek-glass", ["10 oz round glass jar", "16 oz PET jar"], 9, true);
  const component = (stockItem: string, code: string, format: string, material: string, grams: number, recycled: number, share: string) =>
    one(
      `insert into components (supplier_id, request_id, stock_item, supplier_code, format, material,
         weight_grams, recycled_pct, share_scope, submitted_by_name, submitted_by_email, submitted_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Luis Ferreira', 'specs@ridgelineglass.example', now() - interval '2 days')
       returning id`,
      [glass, glassReq, stockItem, code, format, material, grams, recycled, share],
    );
  const jar10 = await component("10 oz round glass jar, flint", "RG-1063", "jar", "glass", 198, 25, "any_buyer");
  const jar16 = await component("16 oz PET jar, clear", "RG-P1670", "jar", "pet", 38.5, 0, "requesting_brand");
  await c.query("insert into sku_components (sku_id, component_id) values ($1, $2), ($3, $4)", [almond, jar10, peanut, jar16]);

  // Coastal Closures: the request the README points you at.
  await request(closures, SAMPLE_TOKEN, ["63 mm metal lug lid", "70 mm polypropylene lid"], 3, false);
  // Brightprint hasn't answered in 25 days, so the worker flags it overdue.
  await request(labels, "sample-quill-creek-labels", ["Front and back labels, almond butter", "Front and back labels, peanut butter"], 25, false);
  await request(pouches, "sample-quill-creek-pouch", ["12 oz stand-up pouch with zipper"], 6, false);
});

console.log(`seed: added ${BRAND} with four suppliers and four spec requests`);
await pool.end();
