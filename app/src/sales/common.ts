// What every sales reader produces, and the small helpers they share.

export type SalesSource = "shopify" | "amazon" | "wholesale";
export const SOURCE_NAMES: Record<SalesSource, string> = { shopify: "Shopify", amazon: "Amazon", wholesale: "Wholesale" };

export interface OrderLine {
  orderRef: string;
  sku: string;
  state: string;
  country: string;
  quantity: number;
  orderedOn: string;
  /** The same order's number in another source, when the file says so. */
  linkedTo: { source: SalesSource; ref: string } | null;
  /** The product's name as the file gives it, if it does. Only used to suggest a name for a SKU that isn't listed. */
  productName?: string | null;
}

export interface SetAside {
  reason: string;
  rows: number;
  units: number;
  examples: string[];
}

export interface ParsedSales {
  lines: OrderLine[];
  rowsRead: number;
  setAside: SetAside[];
}

// Full names for every state, since Amazon and hand-kept sheets write them
// both ways. Only California, Colorado and Oregon are priced, but an order
// to Nevada should read as NV, not as a state we failed to recognise.
const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA",
  "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  "puerto rico": "PR",
};

export function stateCode(raw: string): string {
  const v = raw.trim().replace(/\.$/, "");
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase();
  return STATES[v.toLowerCase()] ?? v;
}

export function countryCode(raw: string): string {
  const v = raw.trim().toUpperCase();
  return v === "UNITED STATES" || v === "USA" || v === "UNITED STATES OF AMERICA" ? "US" : v;
}

/** Order numbers compare without a leading "#", spaces or case: "#1001" in Shopify is "1001" on a wholesale sheet. */
export function sameRef(ref: string): string {
  return ref.trim().replace(/^#/, "").toLowerCase();
}

export class SetAsideTally {
  private readonly byReason = new Map<string, SetAside>();
  add(reason: string, units: number, example: string): void {
    const s = this.byReason.get(reason) ?? { reason, rows: 0, units: 0, examples: [] };
    s.rows++;
    s.units += units;
    if (s.examples.length < 3 && !s.examples.includes(example)) s.examples.push(example);
    this.byReason.set(reason, s);
  }
  list(): SetAside[] {
    return [...this.byReason.values()];
  }
}

/** Adds a line, or adds its quantity to the same order, SKU and state already read from this file. */
export function mergeLine(into: Map<string, OrderLine>, line: OrderLine): void {
  const key = `${line.orderRef}\u0000${line.sku}\u0000${line.state}`;
  const prior = into.get(key);
  if (prior) prior.quantity += line.quantity;
  else into.set(key, line);
}

/** Finds a column by any of its names, ignoring case and spaces. */
export function columnFinder(header: string[]): (...names: string[]) => number {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  const at = header.map(norm);
  return (...names) => {
    for (const n of names) {
      const i = at.indexOf(norm(n));
      if (i >= 0) return i;
    }
    return -1;
  };
}

/** Shopify's export has "Lineitem sku", Amazon's report "amazon-order-id"; anything else is read as a wholesale sheet. */
export function detectSource(text: string): SalesSource {
  const head = text.slice(0, 4000).split(/\r?\n/)[0].toLowerCase();
  if (head.includes("lineitem sku")) return "shopify";
  if (head.includes("amazon-order-id")) return "amazon";
  return "wholesale";
}
