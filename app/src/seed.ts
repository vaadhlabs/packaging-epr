// Seeds one made-up brand, its suppliers and a few spec requests so the spec
// form has something to show on a fresh install, then a year of sample sales
// so the fee estimate has something to work on. Each part runs once: if the
// brand is already there, or already has sales, that part leaves everything
// alone, including anything you entered.
// Don't run this on a hosted copy: the open request below has a fixed link.
import { readFileSync } from "node:fs";
import { pool, withTransaction } from "./db.ts";
import { parseShopifyOrders } from "./sales/shopify.ts";
import { importSales } from "./sales/import.ts";
import { parseAmazonOrders } from "./sales/amazon.ts";
import { parseWholesaleOrders } from "./sales/wholesale.ts";

const BRAND = "Quill Creek Provisions";
const SAMPLE_TOKEN = "sample-quill-creek-closures";

const exists = await pool.query("select 1 from brands where name = $1", [BRAND]);
if (exists.rowCount) {
  console.log(`seed: ${BRAND} is already there`);
} else {
  await seedBrand();
  console.log(`seed: added ${BRAND} with four suppliers and four spec requests`);
}
await seedFeeSample();
await seedOtherChannels();
await seedPeople();
await pool.end();

async function seedBrand() {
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
}

// The gift box spec, the facts the fee rules need about each sample component,
// and the brand's 2026 Shopify orders (app/sample/quill-creek-shopify-orders.csv,
// made up, with the awkward rows a real export has: multi-line orders,
// a cancellation, a Canadian order, local pickup, a gift card, a SKU the
// brand hasn't listed and some 2025 orders).
async function seedFeeSample() {
  const brand = (await pool.query("select id from brands where name = $1", [BRAND])).rows[0];
  if (!brand) return;
  if ((await pool.query("select 1 from sales_imports where brand_id = $1", [brand.id])).rowCount) {
    console.log(`seed: ${BRAND} already has sales, nothing to do`);
    return;
  }
  const csv = readFileSync(new URL("../sample/quill-creek-shopify-orders.csv", import.meta.url), "utf8");
  const result = await withTransaction(async (c) => {
    const one = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0]?.id as string | undefined;
    const component = (token: string, item: string) =>
      one(`select c.id from components c join spec_requests r on r.id = c.request_id where r.token = $1 and c.stock_item = $2`, [token, item]);
    const sku = (code: string) => one("select id from skus where brand_id = $1 and code = $2", [brand.id, code]);

    if (!(await component("sample-quill-creek-giftbox", "Trio gift box, folding carton"))) {
      const supplier = await one(
        `insert into suppliers (name, contact_email) values ('Pinecrest Paperboard', 'specs@pinecrestpaper.example')
         on conflict (name) do update set contact_email = excluded.contact_email returning id`, [],
      );
      const req = await one(
        `insert into spec_requests (token, brand_id, supplier_id, items, sent_at, answered_at)
         values ('sample-quill-creek-giftbox', $1, $2, '{"Trio gift box, folding carton"}', now() - interval '12 days', now() - interval '4 days')
         returning id`,
        [brand.id, supplier],
      );
      await c.query(
        `insert into components (supplier_id, request_id, stock_item, supplier_code, format, material, weight_grams,
           recycled_pct, share_scope, submitted_by_name, submitted_by_email, submitted_at)
         values ($1, $2, 'Trio gift box, folding carton', 'PP-T3-SBS', 'carton', 'paperboard', 85, 35, 'requesting_brand',
           'Mara Quinn', 'specs@pinecrestpaper.example', now() - interval '4 days')`,
        [supplier, req],
      );
    }
    const jar10 = await component("sample-quill-creek-glass", "10 oz round glass jar, flint");
    const jar16 = await component("sample-quill-creek-glass", "16 oz PET jar, clear");
    const box = await component("sample-quill-creek-giftbox", "Trio gift box, folding carton");
    const gift = await sku("QC-GIFT-3");
    // The trio is three 10 oz jars in one carton.
    if (gift && jar10 && box) {
      await c.query(
        `insert into sku_components (sku_id, component_id, units_per_sku) values ($1, $2, 3), ($1, $3, 1)
         on conflict (sku_id, component_id) do nothing`,
        [gift, jar10, box],
      );
    }
    const facts = [[jar10, false, null], [jar16, false, true], [box, false, null]] as const;
    for (const [id, small, clear] of facts) {
      if (!id) continue;
      await c.query(
        `insert into component_facts (component_id, small_format, clear, set_by, note)
         values ($1, $2, $3, 'Sample data', 'Made up for the sample brand') on conflict (component_id) do nothing`,
        [id, small, clear],
      );
    }
    return importSales(c, brand.id, "shopify", "quill-creek-shopify-orders.csv", parseShopifyOrders(csv));
  });
  console.log(`seed: added ${result.added} sample order lines for ${BRAND}`);
}

// The brand also sells on Amazon and to shops. Both sample files overlap
// Shopify on purpose: the wholesale sheet repeats the wholesale orders
// entered in Shopify as drafts (two without their Shopify number, one
// short-shipped), and the Amazon report includes Shopify orders Amazon
// shipped for the brand. The estimate counts each order once.
async function seedOtherChannels() {
  const brand = (await pool.query("select id from brands where name = $1", [BRAND])).rows[0];
  if (!brand) return;
  if ((await pool.query("select 1 from sales_imports where brand_id = $1 and source in ('amazon', 'wholesale')", [brand.id])).rowCount) {
    console.log(`seed: ${BRAND} already has Amazon or wholesale sales, nothing to do`);
    return;
  }
  const read = (name: string) => readFileSync(new URL(`../sample/${name}`, import.meta.url), "utf8");
  const [amazon, wholesale] = await withTransaction(async (c) => [
    await importSales(c, brand.id, "amazon", "quill-creek-amazon-all-orders.txt", parseAmazonOrders(read("quill-creek-amazon-all-orders.txt"))),
    await importSales(c, brand.id, "wholesale", "quill-creek-wholesale.csv", parseWholesaleOrders(read("quill-creek-wholesale.csv"))),
  ]);
  console.log(`seed: added ${amazon.added} Amazon and ${wholesale.added} wholesale sample order lines for ${BRAND}`);
}

// People to sign in as on a local copy: one staff account, and Quill Creek's
// owner and one member. The addresses are made up; sign-in emails for them
// land in the local mail catcher. Each is added once.
async function seedPeople() {
  const brand = (await pool.query("select id from brands where name = $1", [BRAND])).rows[0];
  const staff = await pool.query(
    "insert into users (email, name, is_staff) values ('staff@example.test', 'Sample staff', true) on conflict (email) do nothing returning id",
  );
  if (!brand || !staff.rowCount) return;
  for (const [email, name, role] of [["dana@quillcreek.example", "Dana Ortiz", "owner"], ["sam@quillcreek.example", "Sam Reyes", "member"]]) {
    const u = await pool.query(
      "insert into users (email, name) values ($1, $2) on conflict (email) do update set name = users.name returning id", [email, name],
    );
    await pool.query(
      "insert into memberships (user_id, brand_id, role, added_by) values ($1, $2, $3, $4) on conflict do nothing",
      [u.rows[0].id, brand.id, role, staff.rows[0].id],
    );
  }
  console.log(`seed: added staff@example.test as staff, and Quill Creek's owner and one member`);
}
