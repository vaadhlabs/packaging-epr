// Adds a brand that signed up, with its SKUs, or adds SKUs to one already on file.
//   npm run brand -w app -- --name "Brand" [--contact "Name"] [--email a@b.com] [--sku "CODE=Product name" ...]
//   npm run brand -w app -- --name "Brand" --skus-csv skus.csv     (or --skus-csv - to read stdin)
// The CSV has the SKU code in the first column and the product name in the
// second; a header row is skipped. Running it again is safe: SKUs already on
// file keep their names unless the new list renames them.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor, record } from "../audit.ts";
import { parseCsv } from "../csv.ts";

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    contact: { type: "string" },
    email: { type: "string" },
    sku: { type: "string", multiple: true },
    "skus-csv": { type: "string" },
    by: { type: "string" },
  },
});

const fail = (msg: string) => { console.error(msg); process.exit(1); };
if (!values.name?.trim()) {
  fail('Usage: npm run brand -w app -- --name "Brand" [--contact "Name"] [--email a@b.com] [--sku "CODE=Product name" ...] [--skus-csv file.csv|-]');
}

const skus: [string, string][] = [];
for (const s of values.sku ?? []) {
  const at = s.indexOf("=");
  if (at < 1) fail(`Write each --sku as CODE=Product name. This one has no code: "${s}"`);
  skus.push([s.slice(0, at).trim(), s.slice(at + 1).trim()]);
}
if (values["skus-csv"]) {
  const file = values["skus-csv"];
  const rows = parseCsv(readFileSync(file === "-" ? 0 : file, "utf8"));
  const header = rows[0] && /^(sku|code|variant sku)/i.test(rows[0][0]?.trim() ?? "");
  for (const [i, r] of rows.entries()) {
    if (i === 0 && header) continue;
    const [code, name] = [r[0]?.trim() ?? "", r[1]?.trim() ?? ""];
    if (!code) fail(`Row ${i + 1} of the SKU file has no code in the first column.`);
    skus.push([code, name || code]);
  }
}

const result = await withTransaction(async (c) => {
  const brand = await c.query(
    `insert into brands (name, contact_name, contact_email) values ($1, $2, $3)
     on conflict (name) do update set contact_name = coalesce(excluded.contact_name, brands.contact_name),
                                      contact_email = coalesce(excluded.contact_email, brands.contact_email)
     returning id, (xmax = 0) as created`,
    [values.name!.trim(), values.contact ?? null, values.email ?? null],
  );
  const id = brand.rows[0].id;
  let added = 0;
  for (const [code, name] of skus) {
    const r = await c.query(
      `insert into skus (brand_id, code, name) values ($1, $2, $3)
       on conflict (brand_id, code) do update set name = excluded.name returning (xmax = 0) as created`,
      [id, code, name],
    );
    if (r.rows[0].created) added++;
  }
  const total = (await c.query("select count(*)::int as n from skus where brand_id = $1", [id])).rows[0].n;
  await record(c, commandLineActor(values.by), {
    action: brand.rows[0].created ? "brand_added" : "brand_updated", brandId: id,
    summary: `${brand.rows[0].created ? "Added" : "Updated"} ${values.name!.trim()}: ${added} new SKUs, ${skus.length - added} renamed or unchanged`,
    details: { skus: skus.map(([code]) => code) },
  });
  return { created: brand.rows[0].created as boolean, added, updated: skus.length - added, total };
});

console.log(
  `${result.created ? "Added" : "Updated"} ${values.name!.trim()}: ${result.added} new ${result.added === 1 ? "SKU" : "SKUs"}` +
    (result.updated ? `, ${result.updated} already on file` : "") +
    `, ${result.total} in all.`,
);
await pool.end();
