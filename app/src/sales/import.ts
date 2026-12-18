// Stores parsed order lines for a brand. An order line already on file from
// the same source (same order, SKU and ship-to state) is counted, not added
// again. If its quantity differs we keep the first figure and say so, since
// an edited order is something a person should look at. Matching the same
// order across sources happens later, in count-once.ts, so it sees every
// file whatever order they arrive in.
import type pg from "pg";
import type { ParsedSales, SalesSource } from "./common.ts";

export interface ImportResult {
  importId: string;
  added: number;
  alreadyCounted: number;
  linked: number;
  changedSinceFirstImport: string[];
  setAside: ParsedSales["setAside"];
  unknownSkus: string[];
}

export async function importSales(
  c: pg.PoolClient,
  brandId: string,
  source: SalesSource,
  fileName: string | null,
  parsed: ParsedSales,
  uploadedBy: string | null = null,
): Promise<ImportResult> {
  const imp = await c.query(
    `insert into sales_imports (brand_id, source, file_name, lines_added, lines_already_counted, lines_set_aside, summary, uploaded_by)
     values ($1, $2, $3, 0, 0, 0, '{}', $4) returning id`,
    [brandId, source, fileName, uploadedBy],
  );
  const importId: string = imp.rows[0].id;
  let added = 0;
  let alreadyCounted = 0;
  const changed: string[] = [];

  for (const l of parsed.lines) {
    const r = await c.query(
      `insert into sales_lines (brand_id, import_id, source, order_ref, sku_code, ship_state, ship_country, quantity, ordered_on, linked_source, linked_ref, product_name)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (brand_id, source, order_ref, sku_code, ship_state) do nothing`,
      [brandId, importId, source, l.orderRef, l.sku, l.state, l.country, l.quantity, l.orderedOn, l.linkedTo?.source ?? null, l.linkedTo?.ref ?? null, l.productName?.slice(0, 200) ?? null],
    );
    if (r.rowCount) { added++; continue; }
    alreadyCounted++;
    const prior = await c.query(
      "select quantity from sales_lines where brand_id = $1 and source = $2 and order_ref = $3 and sku_code = $4 and ship_state = $5",
      [brandId, source, l.orderRef, l.sku, l.state],
    );
    if (prior.rows[0] && prior.rows[0].quantity !== l.quantity) {
      changed.push(`${l.orderRef} ${l.sku}: ${prior.rows[0].quantity} on file, ${l.quantity} in this file`);
    }
  }

  const known = new Set((await c.query("select code from skus where brand_id = $1", [brandId])).rows.map((r) => r.code));
  const unknownSkus = [...new Set(parsed.lines.map((l) => l.sku).filter((s) => !known.has(s)))].sort();
  const linked = parsed.lines.filter((l) => l.linkedTo).length;
  const setAsideRows = parsed.setAside.reduce((t, s) => t + s.rows, 0);
  await c.query(
    `update sales_imports set lines_added = $2, lines_already_counted = $3, lines_set_aside = $4, summary = $5 where id = $1`,
    [importId, added, alreadyCounted, setAsideRows, JSON.stringify({ rowsRead: parsed.rowsRead, setAside: parsed.setAside, changed, unknownSkus, linked })],
  );
  return { importId, added, alreadyCounted, linked, changedSinceFirstImport: changed, setAside: parsed.setAside, unknownSkus };
}

/** The audit record for an import, the same from the screens and the command line. */
export function salesEvent(brandId: string, sourceName: string, fileName: string | null, r: ImportResult) {
  return {
    action: "sales_imported", brandId,
    summary: `Imported a ${sourceName} file${fileName ? ` (${fileName})` : ""}: ${r.added} order lines added, ${r.alreadyCounted} already on file`,
    details: { importId: r.importId, added: r.added, alreadyCounted: r.alreadyCounted, setAside: r.setAside, unknownSkus: r.unknownSkus },
  };
}
