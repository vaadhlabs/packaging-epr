// Decisions our staff make that the rules can't: the facts about a component
// the spec form doesn't ask (small format, clear), a CAA category picked by
// hand with a reason, and whether two orders from different files are one.
// The staff screens and the component and match commands both call these.
import type pg from "pg";
import { record, type Actor } from "../audit.ts";
import { categoryKeys, STATE_NAMES, STATES, type State } from "../fees/rate-data.ts";
import { sameRef, SOURCE_NAMES, type SalesSource } from "../sales/common.ts";
import { Refusal } from "./actions.ts";

type Db = pg.PoolClient;

interface Comp { id: string; stock_item: string; supplier: string; brand_id: string | null }

async function component(c: Db, id: string): Promise<Comp> {
  const r = await c.query(
    `select c.id, c.stock_item, s.name as supplier, r.brand_id
       from components c join suppliers s on s.id = c.supplier_id left join spec_requests r on r.id = c.request_id
      where c.id = $1`,
    [id],
  );
  if (!r.rowCount) throw new Refusal("There's no such component.", 404);
  return r.rows[0];
}

/** Facts describe the item, so they hold for every brand that uses the spec. null leaves a fact as it is. */
export async function setFacts(c: Db, actor: Actor, by: string, componentId: string, f: { small: boolean | null; clear: boolean | null; note?: string | null }, brandId?: string): Promise<string> {
  if (!by.trim()) throw new Refusal("Say who decided this, so the estimate can show it.");
  if (f.small === null && f.clear === null) throw new Refusal("Answer at least one of the two questions.");
  const comp = await component(c, componentId);
  await c.query(
    `insert into component_facts (component_id, small_format, clear, set_by, note) values ($1, $2, $3, $4, $5)
     on conflict (component_id) do update set
       small_format = coalesce($2, component_facts.small_format), clear = coalesce($3, component_facts.clear),
       set_by = $4, note = coalesce($5, component_facts.note), set_at = now()`,
    [comp.id, f.small, f.clear, by.trim(), f.note?.trim() || null],
  );
  const said = [f.small !== null && `small format ${f.small ? "yes" : "no"}`, f.clear !== null && `clear ${f.clear ? "yes" : "no"}`].filter(Boolean).join(", ");
  await record(c, actor, {
    action: "component_facts_set", brandId: brandId ?? comp.brand_id, summary: `"${comp.stock_item}" (${comp.supplier}): ${said}`,
    details: { componentId: comp.id, small: f.small, clear: f.clear, note: f.note ?? null },
  });
  return `Recorded for "${comp.stock_item}": ${said}.`;
}

export function stateOf(raw: unknown): State {
  const st = String(raw ?? "").toUpperCase() as State;
  if (!STATES.includes(st)) throw new Refusal(`Say which state: ${STATES.join(", ")}.`);
  return st;
}

export async function pickCategory(c: Db, actor: Actor, by: string, componentId: string, state: State, rawKey: string, reason: string, brandId?: string): Promise<string> {
  if (!by.trim()) throw new Refusal("Say who decided this, so the estimate can show it.");
  const comp = await component(c, componentId);
  const keys = categoryKeys(state);
  const key = keys.has(rawKey) ? rawKey : keys.has(rawKey.toUpperCase()) ? rawKey.toUpperCase() : null;
  if (!key) throw new Refusal(`${STATE_NAMES[state]} has no category "${rawKey}".`);
  if (!reason.trim()) throw new Refusal("Give the reason, in a sentence someone checking the filing would understand.");
  await c.query(
    `insert into component_categories (component_id, state, category_key, reason, decided_by) values ($1, $2, $3, $4, $5)
     on conflict (component_id, state) do update set category_key = $3, reason = $4, decided_by = $5, decided_at = now()`,
    [comp.id, state, key, reason.trim(), by.trim()],
  );
  await record(c, actor, {
    action: "category_picked", brandId: brandId ?? comp.brand_id,
    summary: `"${comp.stock_item}": ${STATE_NAMES[state]} category ${key}, ${keys.get(key)}. ${reason.trim()}`,
    details: { componentId: comp.id, state, category: key, reason: reason.trim() },
  });
  return `${STATE_NAMES[state]}: "${comp.stock_item}" is now ${key}, ${keys.get(key)}.`;
}

export async function clearCategory(c: Db, actor: Actor, componentId: string, state: State, brandId?: string): Promise<string> {
  const comp = await component(c, componentId);
  const r = await c.query("delete from component_categories where component_id = $1 and state = $2", [comp.id, state]);
  if (!r.rowCount) return `No ${STATE_NAMES[state]} category was picked for "${comp.stock_item}".`;
  await record(c, actor, {
    action: "category_cleared", brandId: brandId ?? comp.brand_id, summary: `"${comp.stock_item}": ${STATE_NAMES[state]} category left to the rules again`,
    details: { componentId: comp.id, state },
  });
  return `Removed the picked ${STATE_NAMES[state]} category. The rules decide it again.`;
}

export interface OrderRef { source: SalesSource; ref: string }

/** Reads "Shopify #1004", "Amazon 113-...", "Wholesale INV-2051" into a source and a number. */
export function readOrderName(text: string): OrderRef {
  const m = /^\s*(shopify|amazon|wholesale)\s+(.+)$/i.exec(text);
  if (!m) throw new Refusal(`Name an order as its source and number, like "Shopify #1004", "Amazon 113-1234567-1234567" or "Wholesale INV-2051". "${text}" isn't one.`);
  return { source: m[1].toLowerCase() as SalesSource, ref: m[2].trim() };
}

/** Settles whether two orders from different files are one order. Until settled, both count. */
export async function decideMatch(c: Db, actor: Actor, by: string, brandId: string, x: OrderRef, y: OrderRef, same: boolean, reason: string): Promise<string> {
  if (!by.trim() || !reason.trim()) throw new Refusal("Say who decided, and why, so the estimate can show it.");
  const brand = (await c.query("select name from brands where id = $1", [brandId])).rows[0].name as string;
  const resolve = async (o: OrderRef): Promise<OrderRef> => {
    if (!(o.source in SOURCE_NAMES)) throw new Refusal(`"${o.source}" isn't a sales source.`);
    const rows = (await c.query("select distinct order_ref from sales_lines where brand_id = $1 and source = $2", [brandId, o.source])).rows;
    const hit = rows.find((r) => sameRef(r.order_ref) === sameRef(o.ref));
    if (!hit) throw new Refusal(`${brand} has no ${SOURCE_NAMES[o.source]} order ${o.ref} on file.`);
    return { source: o.source, ref: hit.order_ref };
  };
  const [a, b] = [await resolve(x), await resolve(y)].sort((p, q) => `${p.source} ${p.ref}`.localeCompare(`${q.source} ${q.ref}`));
  if (a.source === b.source) throw new Refusal("Both orders come from the same source. Orders within one file are never the same order.");
  await c.query(
    `insert into order_matches (brand_id, source_a, ref_a, source_b, ref_b, same, reason, decided_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (brand_id, source_a, ref_a, source_b, ref_b) do update set same = $6, reason = $7, decided_by = $8, decided_at = now()`,
    [brandId, a.source, a.ref, b.source, b.ref, same, reason.trim(), by.trim()],
  );
  const name = (o: OrderRef) => `${SOURCE_NAMES[o.source]} ${o.ref}`;
  await record(c, actor, {
    action: same ? "orders_matched" : "orders_kept_apart", brandId,
    summary: `${name(a)} and ${name(b)} ${same ? "are one order" : "are separate orders"}: ${reason.trim()}`,
    details: { a, b, same },
  });
  return same
    ? `${name(a)} and ${name(b)} are now one order for ${brand}, counted once at the larger quantity.`
    : `${name(a)} and ${name(b)} are now separate orders for ${brand}, both counted, and won't be listed again.`;
}
