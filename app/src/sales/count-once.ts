// Counts every unit shipped once, across Shopify, Amazon and wholesale files.
//
// Each record says "at least this many units went out on this order", so
// records that are the same order count as the largest of them, never the
// sum, and a record that matches nothing counts in full.
//
// Two records are the same order when a file says so (Amazon's
// merchant-order-id naming a Shopify order, a Shopify order whose notes
// carry an Amazon order number, a wholesale row's "Shopify order" column),
// or when a person has said so. Same order, same SKU, same ship-to state:
// counted once, at the largest quantity any source gives.
//
// Where nothing links two records that might be one order (a wholesale
// invoice and a Shopify draft order with the same SKU, state and quantity a
// few days apart), both count and the pair is listed for a person to settle.
// Counting them once would be the tidier guess, but under-reporting a
// state's packaging is the costlier mistake.

import { sameRef, SOURCE_NAMES, type SalesSource } from "./common.ts";

export interface OrderId {
  source: SalesSource;
  ref: string;
}

export interface StoredLine extends OrderId {
  sku: string;
  state: string;
  quantity: number;
  orderedOn: string;
  linkedTo: OrderId | null;
}

export interface MatchDecision {
  a: OrderId;
  b: OrderId;
  same: boolean;
  by: string;
  reason: string;
}

/** Units of one SKU to one state on one order, however many sources carried it. */
export interface CountedSale {
  sku: string;
  state: string;
  units: number;
  orderedOn: string;
  /** Every order number that is this order, e.g. "Shopify #1001", "Amazon 113-...". */
  orders: string[];
  countedFrom: SalesSource;
  /** Units other sources gave for the same order, left out because they're the same units. */
  alsoIn: { source: SalesSource; units: number }[];
}

export interface PossibleDuplicate {
  a: OrderId;
  b: OrderId;
  sku: string;
  state: string;
  units: number;
  daysApart: number;
  orderedOn: string;
}

export interface CountResult {
  sales: CountedSale[];
  possible: PossibleDuplicate[];
  notes: string[];
}

const SOURCE_ORDER: SalesSource[] = ["shopify", "amazon", "wholesale"];
const key = (o: OrderId) => `${o.source}\u0000${sameRef(o.ref)}`;
export const orderName = (o: OrderId) => `${SOURCE_NAMES[o.source]} ${o.ref}`;
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** How far apart a wholesale invoice and a store order can be and still look like one order. */
export const POSSIBLE_DUPLICATE_DAYS = 7;

export function countOnce(lines: StoredLine[], decisions: MatchDecision[] = []): CountResult {
  const notes: string[] = [];
  const parent = new Map<string, string>();
  const display = new Map<string, OrderId>();
  for (const l of lines) {
    const k = key(l);
    if (!parent.has(k)) { parent.set(k, k); display.set(k, { source: l.source, ref: l.ref }); }
  }
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(rb, ra);
  };

  // Links the files make.
  const unresolved = new Map<SalesSource, Set<string>>();
  for (const l of lines) {
    if (!l.linkedTo) continue;
    const target = key(l.linkedTo);
    if (parent.has(target)) union(key(l), target);
    else {
      const s = unresolved.get(l.source) ?? new Set();
      s.add(`${l.ref} (names ${orderName(l.linkedTo)})`);
      unresolved.set(l.source, s);
    }
  }
  for (const [source, refs] of unresolved) {
    const list = [...refs];
    notes.push(
      `${list.length} ${SOURCE_NAMES[source]} ${list.length === 1 ? "order names" : "orders name"} an order we have no import for, so ${list.length === 1 ? "it counts" : "they count"} on ${list.length === 1 ? "its" : "their"} own: ` +
        `${list.slice(0, 3).join(", ")}${list.length > 3 ? ", and more" : ""}. If the other file exists, import it and they will count once.`,
    );
  }
  // Links people made.
  const separate = new Set<string>();
  for (const d of decisions) {
    const [a, b] = [key(d.a), key(d.b)];
    if (d.same) { if (parent.has(a) && parent.has(b)) union(a, b); }
    else separate.add([a, b].sort().join("\u0001"));
  }

  // Group lines by order, then by SKU and state within the order.
  const groups = new Map<string, StoredLine[]>();
  for (const l of lines) {
    const r = find(key(l));
    groups.set(r, [...(groups.get(r) ?? []), l]);
  }

  const sales: CountedSale[] = [];
  const entries: { root: string; sources: Set<SalesSource>; members: string[]; sale: CountedSale }[] = [];
  for (const [root, members] of groups) {
    const orderKeys = [...new Set(members.map(key))];
    const orders = orderKeys.map((k) => orderName(display.get(k)!));
    const bySkuState = new Map<string, StoredLine[]>();
    for (const l of members) bySkuState.set(`${l.sku}\u0000${l.state}`, [...(bySkuState.get(`${l.sku}\u0000${l.state}`) ?? []), l]);

    if (orderKeys.length > 1) {
      // The same order shipped to different states in different files.
      const statesBySku = new Map<string, Set<string>>();
      for (const l of members) statesBySku.set(l.sku, (statesBySku.get(l.sku) ?? new Set()).add(l.state));
      for (const [sku, states] of statesBySku) {
        if (states.size > 1) notes.push(`${orders.join(" and ")} are one order, but the files ship ${sku} to different states (${[...states].join(", ")}). Each state counts it until the address is checked.`);
      }
    }

    for (const ls of bySkuState.values()) {
      const perSource = new Map<SalesSource, number>();
      for (const l of ls) perSource.set(l.source, (perSource.get(l.source) ?? 0) + l.quantity);
      const ranked = [...perSource].sort((a, b) => b[1] - a[1] || SOURCE_ORDER.indexOf(a[0]) - SOURCE_ORDER.indexOf(b[0]));
      const [countedFrom, units] = ranked[0];
      if (new Set(perSource.values()).size > 1) {
        notes.push(`${orders.join(" and ")} are one order with different quantities of ${ls[0].sku}: ${ranked.map(([s, u]) => `${u} in ${SOURCE_NAMES[s]}`).join(", ")}. We count ${units}, the largest.`);
      }
      const sale: CountedSale = {
        sku: ls[0].sku, state: ls[0].state, units, orders,
        orderedOn: ls.map((l) => l.orderedOn).sort()[0],
        countedFrom,
        alsoIn: ranked.slice(1).map(([source, u]) => ({ source, units: u })),
      };
      sales.push(sale);
      entries.push({ root, sources: new Set(perSource.keys()), members: orderKeys, sale });
    }
  }

  // Unlinked wholesale orders that look like a store order: same SKU, state
  // and quantity within a week. Only wholesale: one-jar store orders match
  // each other by chance all day long.
  const possible: PossibleDuplicate[] = [];
  const buckets = new Map<string, typeof entries>();
  for (const e of entries) {
    const b = `${e.sale.sku}\u0000${e.sale.state}\u0000${e.sale.units}`;
    buckets.set(b, [...(buckets.get(b) ?? []), e]);
  }
  for (const bucket of buckets.values()) {
    const wholesale = bucket.filter((e) => e.sources.size === 1 && e.sources.has("wholesale"));
    const store = bucket.filter((e) => !e.sources.has("wholesale"));
    for (const w of wholesale) {
      for (const s of store) {
        const gap = days(w.sale.orderedOn, s.sale.orderedOn);
        if (gap > POSSIBLE_DUPLICATE_DAYS) continue;
        if (w.members.some((m) => s.members.some((n) => separate.has([m, n].sort().join("\u0001"))))) continue;
        possible.push({
          a: display.get(w.members[0])!, b: display.get(s.members[0])!, sku: w.sale.sku, state: w.sale.state,
          units: w.sale.units, daysApart: Math.round(gap), orderedOn: [w.sale.orderedOn, s.sale.orderedOn].sort()[0],
        });
      }
    }
  }

  // Amazon orders pulled into Shopify without their Amazon number look like
  // twins: same day, SKU, state and quantity. A few twins happen by chance;
  // most of a file means the store imports Amazon orders.
  const amazonOnly = entries.filter((e) => e.sources.size === 1 && e.sources.has("amazon"));
  if (amazonOnly.length >= 20) {
    const shop = new Set(entries.filter((e) => e.sources.size === 1 && e.sources.has("shopify")).map((e) => `${e.sale.sku}|${e.sale.state}|${e.sale.units}|${e.sale.orderedOn}`));
    const twins = amazonOnly.filter((e) => shop.has(`${e.sale.sku}|${e.sale.state}|${e.sale.units}|${e.sale.orderedOn}`)).length;
    if (twins / amazonOnly.length >= 0.8) {
      notes.push(
        `${twins} of ${amazonOnly.length} Amazon order lines have a Shopify order on the same day with the same SKU, state and quantity. ` +
          "If the Shopify store pulls in Amazon orders, those sales are in both files and count twice. Check the store's sales channels.",
      );
    }
  }

  return { sales, possible, notes };
}
