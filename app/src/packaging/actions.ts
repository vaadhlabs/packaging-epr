// What a brand does to its product list and its packaging: add or remove
// products, ask a supplier for specs, say which product uses which spec.
// The screens and the command line both call these, so the rules and the
// audit record are the same whoever does it. Each runs inside the caller's
// transaction; a Refusal carries a message for the person, as written.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { record, type Actor } from "../audit.ts";
import { usableSpecs } from "../brand-specs.ts";
import { normaliseEmail } from "../auth/tokens.ts";

type Db = pg.PoolClient;

export class Refusal extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const tidy = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** Reads a pasted product list: one product a line, its SKU code first, then its name after a comma or a tab. */
export function readSkuList(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.search(/[,\t]/);
    const code = tidy(at < 0 ? line : line.slice(0, at)).replace(/^"|"$/g, "");
    const name = tidy(at < 0 ? "" : line.slice(at + 1)).replace(/^"|"$/g, "");
    if (i === 0 && /^(sku|code|variant sku)$/i.test(code)) continue;
    out.push([code, name || code]);
  }
  return out;
}

export async function saveSkus(c: Db, actor: Actor, brandId: string, list: [string, string][]): Promise<{ added: number; renamed: number; total: number }> {
  const clean = list.map(([code, name]) => [tidy(code), tidy(name) || tidy(code)] as [string, string]);
  if (!clean.length) throw new Refusal("Give at least one product: its SKU code and its name.");
  const bad = clean.find(([code]) => !code || code.length > 64);
  if (bad) throw new Refusal(`Each product needs a SKU code of 64 characters or fewer. "${bad[1]}" doesn't have one.`);
  let added = 0;
  let renamed = 0;
  for (const [code, name] of clean) {
    const r = await c.query(
      `insert into skus (brand_id, code, name) values ($1, $2, $3)
       on conflict (brand_id, code) do update set name = excluded.name
       returning (xmax = 0) as created, (select name from skus where brand_id = $1 and code = $2) as was`,
      [brandId, code, name],
    );
    if (r.rows[0].created) added++;
    else if (r.rows[0].was !== name) renamed++;
  }
  const total = (await c.query("select count(*)::int as n from skus where brand_id = $1", [brandId])).rows[0].n;
  if (added || renamed) {
    await record(c, actor, {
      action: "products_saved", brandId,
      summary: `${added} ${added === 1 ? "product" : "products"} added${renamed ? `, ${renamed} renamed` : ""}: ${clean.slice(0, 8).map(([code]) => code).join(", ")}${clean.length > 8 ? ", and more" : ""}`,
      details: { skus: clean.map(([code]) => code) },
    });
  }
  return { added, renamed, total };
}

/** Takes a product off the list, with its packaging links. Its sales stay on file, and count again if it's added back. */
export async function removeSku(c: Db, actor: Actor, brandId: string, code: string): Promise<string> {
  const r = await c.query("delete from skus where brand_id = $1 and code = $2 returning name", [brandId, tidy(code)]);
  if (!r.rowCount) throw new Refusal(`There's no product ${tidy(code)} on the list.`, 404);
  await record(c, actor, { action: "product_removed", brandId, summary: `Removed ${tidy(code)} (${r.rows[0].name}) from the product list`, details: { sku: tidy(code) } });
  return `Removed ${tidy(code)}. Its sales stay on file, and count again if you add it back.`;
}

export interface SpecAsk {
  supplier: unknown;
  email: unknown;
  items: unknown;
  note?: unknown;
}

/** A new spec request: the supplier (added if new), what to ask about, and the link that is its only key. */
export async function requestSpecs(c: Db, actor: Actor, brandId: string, ask: SpecAsk, baseUrl: string) {
  const supplier = tidy(ask.supplier);
  const rawEmail = tidy(ask.email);
  const email = rawEmail ? normaliseEmail(rawEmail) : null;
  const items = (Array.isArray(ask.items) ? ask.items : typeof ask.items === "string" ? ask.items.split(/\r?\n/) : []).map(tidy).filter(Boolean);
  const note = tidy(ask.note) || null;
  if (!supplier || supplier.length > 120) throw new Refusal("Give the supplier's company name, in 120 characters or fewer.");
  if (rawEmail && !email) throw new Refusal(`"${rawEmail}" doesn't look like an email address. Check it, or leave it empty and send the link yourself.`);
  if (!items.length) throw new Refusal("List at least one thing you buy from them, one a line, the way their invoices name it.");
  if (items.length > 40) throw new Refusal("That's more than 40 items. Split them over two requests.");
  const s = await c.query(
    `insert into suppliers (name, contact_email) values ($1, $2)
     on conflict (name) do update set contact_email = coalesce(excluded.contact_email, suppliers.contact_email)
     returning id, contact_email`,
    [supplier, email],
  );
  const token = randomBytes(18).toString("base64url");
  const r = await c.query(
    "insert into spec_requests (token, brand_id, supplier_id, items, note, requested_by) values ($1, $2, $3, $4, $5, $6) returning id",
    [token, brandId, s.rows[0].id, items, note, actor.userId],
  );
  await record(c, actor, {
    action: "spec_requested", brandId,
    summary: `Asked ${supplier} for specs: ${items.join("; ")}`,
    details: { requestId: r.rows[0].id, supplier, items },
  });
  return { id: r.rows[0].id as string, supplier, to: (s.rows[0].contact_email as string | null), items, note, link: `${baseUrl}/spec/${token}` };
}

/** Puts a spec on some of the brand's products, or changes how many each uses. */
export async function linkSpec(c: Db, actor: Actor, brandId: string, componentId: string, skuCodes: string[], units: number): Promise<string[]> {
  const comp = await usableSpec(c, brandId, componentId);
  if (!Number.isInteger(units) || units < 1 || units > 1000) throw new Refusal("Say how many of it go on one product: a whole number from 1.");
  if (!skuCodes.length) throw new Refusal("Pick the products it goes on.");
  const out: string[] = [];
  for (const code of skuCodes.map(tidy)) {
    const sku = await c.query("select id, name from skus where brand_id = $1 and code = $2", [brandId, code]);
    if (!sku.rowCount) throw new Refusal(`There's no product ${code} on the list. Add it first.`);
    await c.query(
      `insert into sku_components (sku_id, component_id, units_per_sku) values ($1, $2, $3)
       on conflict (sku_id, component_id) do update set units_per_sku = excluded.units_per_sku`,
      [sku.rows[0].id, comp.id, units],
    );
    out.push(`${code} (${sku.rows[0].name}) now uses ${units} x "${comp.stock_item}", supplied by ${comp.supplier}`);
    await record(c, actor, {
      action: "packaging_linked", brandId, summary: `${code} now uses ${units} x "${comp.stock_item}" (${comp.supplier})`,
      details: { componentId: comp.id, sku: code, units },
    });
  }
  return out;
}

export async function unlinkSpec(c: Db, actor: Actor, brandId: string, componentId: string, skuCode: string): Promise<string> {
  const comp = await usableSpec(c, brandId, componentId);
  const code = tidy(skuCode);
  const r = await c.query(
    "delete from sku_components where component_id = $1 and sku_id = (select id from skus where brand_id = $2 and code = $3)",
    [comp.id, brandId, code],
  );
  if (!r.rowCount) return `"${comp.stock_item}" wasn't on ${code}.`;
  await record(c, actor, {
    action: "packaging_unlinked", brandId, summary: `Took "${comp.stock_item}" (${comp.supplier}) off ${code}`,
    details: { componentId: comp.id, sku: code },
  });
  return `Took "${comp.stock_item}" off ${code}.`;
}

/**
 * A spec this brand may use: from its own request, or one the supplier shared
 * with any buyer. Any other answers as if it didn't exist, without saying
 * which brand it belongs to: who buys from whom is that brand's business.
 */
async function usableSpec(c: Db, brandId: string, componentId: string) {
  const usable = (await usableSpecs(c, brandId)).find((s) => s.id === componentId);
  if (!usable) throw new Refusal("That spec isn't one this brand can use. Ask the supplier for it with a request of your own.", 404);
  return { id: usable.id, stock_item: usable.stockItem, supplier: usable.supplier };
}
