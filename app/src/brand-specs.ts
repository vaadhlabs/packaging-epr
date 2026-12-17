// Which supplier specs a brand may use, and the rule that decides it: a spec
// from the brand's own request, or one its supplier agreed any buyer may use.
import type pg from "pg";

export interface UsableSpec {
  id: string;
  shortId: string;
  supplier: string;
  stockItem: string;
  supplierCode: string | null;
  format: string;
  material: string;
  weightGrams: number;
  recycledPct: number;
  shareScope: "requesting_brand" | "any_buyer";
  askedBy: string | null;
  submittedBy: string;
  submittedAt: Date;
  skus: string[];
}

export async function findBrand(db: pg.Pool | pg.PoolClient, name: string): Promise<{ id: string; name: string }> {
  const r = await db.query("select id, name from brands where lower(name) = lower($1)", [name.trim()]);
  if (r.rowCount) return r.rows[0];
  const known = (await db.query("select name from brands order by name")).rows.map((b) => b.name);
  throw new Error(`No brand called "${name}". Brands on file: ${known.join(", ") || "none yet"}. Add one with npm run brand.`);
}

/** Specs from this brand's requests, plus specs that any buyer may use from suppliers this brand has asked. */
export async function usableSpecs(db: pg.Pool | pg.PoolClient, brandId: string): Promise<UsableSpec[]> {
  const r = await db.query(
    `select c.id, s.name as supplier, c.stock_item, c.supplier_code, c.format, c.material, c.weight_grams,
            c.recycled_pct, c.share_scope, ab.name as asked_by, c.submitted_by_name, c.submitted_at,
            coalesce(array_agg(k.code order by k.code) filter (where k.id is not null), '{}') as skus
       from components c
       join suppliers s on s.id = c.supplier_id
       left join spec_requests r on r.id = c.request_id
       left join brands ab on ab.id = r.brand_id
       left join sku_components sc on sc.component_id = c.id
       left join skus k on k.id = sc.sku_id and k.brand_id = $1
      where r.brand_id = $1
         or (c.share_scope = 'any_buyer'
             and c.supplier_id in (select supplier_id from spec_requests where brand_id = $1))
      group by c.id, s.name, ab.name
      order by s.name, c.stock_item, c.submitted_at`,
    [brandId],
  );
  return r.rows.map((row) => ({
    id: row.id,
    shortId: row.id.slice(0, 8),
    supplier: row.supplier,
    stockItem: row.stock_item,
    supplierCode: row.supplier_code,
    format: row.format,
    material: row.material,
    weightGrams: Number(row.weight_grams),
    recycledPct: Number(row.recycled_pct),
    shareScope: row.share_scope,
    askedBy: row.asked_by,
    submittedBy: row.submitted_by_name,
    submittedAt: row.submitted_at,
    skus: row.skus,
  }));
}
