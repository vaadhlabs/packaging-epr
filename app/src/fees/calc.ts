// The fee arithmetic, with no database: units shipped into a state, times the
// weight of each component on the SKU, times CAA's rate for the component's
// category. Every line keeps what it was made from, so any figure can be
// walked back to the orders, the supplier's spec and the rate's page.
//
// The rate lookup is a dated-rate rule: the row with the newest
// effective_from that is in force on the day wins.

import type { State } from "./rate-data.ts";
import type { Placement } from "./categories.ts";

export const GRAMS_PER_LB = 453.59237;
export const GRAMS_PER_TON = { metric: 1_000_000, short: 907_184.74 } as const;

export interface Rate {
  id: string;
  state: State;
  key: string;
  code: string | null;
  name: string;
  programYear: number;
  perLb: number;
  reusePerLb: number;
  ppmfPerLb: number;
  ppmfPerUnit: number;
  sourceTitle: string;
  sourceUrl: string;
  sourcePage: number;
  readOn: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface Tier {
  tonUnit: "metric" | "short";
  minTons: number;
  maxTons: number;
  fee: number;
  condition: string | null;
  sourceTitle: string;
  sourceUrl: string;
  sourcePage: number;
}

export interface SoldSku {
  sku: string;
  name: string | null;
  units: number;
  orderLines: number;
  /** Where the units came from, e.g. "Shopify 1,200; wholesale 4,800". */
  sources?: string;
  /** Units another file also carried for the same orders, counted once. */
  countedOnce?: number;
}

export interface PackedComponent {
  componentId: string;
  shortId: string;
  stockItem: string;
  supplier: string;
  material: string;
  weightGrams: number;
  unitsPerSku: number;
  specFrom: string;
  /** Where the category came from: a rule, or a hand decision. Unplaced components carry the question instead. */
  placement: Placement & { decidedBy?: string };
}

export interface FeeLine {
  sku: string;
  product: string | null;
  unitsSold: number;
  orderLines: number;
  unitsBySource: string | null;
  unitsCountedOnce: number;
  component: string;
  componentId: string;
  supplier: string;
  specFrom: string;
  unitsPerSku: number;
  componentsShipped: number;
  gramsEach: number;
  pounds: number;
  category: string | null;
  categoryName: string | null;
  categoryWhy: string;
  perLb: number | null;
  weightFee: number | null;
  plasticFee: number | null;
  componentFee: number | null;
  fee: number | null;
  rateSource: string | null;
  gap: string | null;
}

export interface StateEstimate {
  state: State;
  lines: FeeLine[];
  pounds: number;
  poundsPriced: number;
  perPoundTotal: number;
  flat: { fee: number; tons: number; tonUnit: "metric" | "short"; tier: Tier } | null;
  flatNote: string | null;
  /** Everything left out of the figure, in words. */
  gaps: string[];
  /** The gaps that are whole SKUs with no packaging, which have no line of their own. */
  skuGaps: string[];
  /** The same SKUs, as data: sold here but not on the brand's list, or with no packaging linked. */
  unknownSkus: { sku: string; units: number }[];
  unpackedSkus: { sku: string; name: string; units: number }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const count = (n: number) => n.toLocaleString("en-US");
const PLASTIC_MATERIALS = new Set(["pet", "hdpe", "pvc", "ldpe", "pp", "ps", "other_plastic"]);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The rate row in force on asOf: newest effective_from on or before it, not yet closed. */
export function rateInForce<T extends { effectiveFrom: string; effectiveTo: string | null }>(rows: T[], asOf: string): T | null {
  return rows
    .filter((r) => r.effectiveFrom <= asOf && (r.effectiveTo === null || r.effectiveTo > asOf))
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0] ?? null;
}

export function estimateState(
  state: State,
  sold: SoldSku[],
  packaging: Map<string, PackedComponent[]>,
  rates: Map<string, Rate>,
  tiers: Tier[],
): StateEstimate {
  const lines: FeeLine[] = [];
  const gaps: string[] = [];
  const skuGaps: string[] = [];
  const unknownSkus: StateEstimate["unknownSkus"] = [];
  const unpackedSkus: StateEstimate["unpackedSkus"] = [];

  for (const s of sold) {
    const comps = packaging.get(s.sku) ?? [];
    if (comps.length === 0) {
      if (s.name === null) unknownSkus.push({ sku: s.sku, units: s.units });
      else unpackedSkus.push({ sku: s.sku, name: s.name, units: s.units });
      skuGaps.push(
        s.name === null
          ? `${count(s.units)} units of ${s.sku} were shipped here, but ${s.sku} isn't one of the brand's SKUs. Add it, or check the SKU in the sales file.`
          : `${count(s.units)} units of ${s.sku} (${s.name}) were shipped here with no packaging linked, so they add nothing yet.`,
      );
      gaps.push(skuGaps[skuGaps.length - 1]);
      continue;
    }
    for (const c of comps) {
      const shipped = s.units * c.unitsPerSku;
      const pounds = (shipped * c.weightGrams) / GRAMS_PER_LB;
      const base = {
        sku: s.sku, product: s.name, unitsSold: s.units, orderLines: s.orderLines,
        unitsBySource: s.sources ?? null, unitsCountedOnce: s.countedOnce ?? 0,
        component: c.stockItem, componentId: c.shortId, supplier: c.supplier, specFrom: c.specFrom,
        unitsPerSku: c.unitsPerSku, componentsShipped: shipped, gramsEach: c.weightGrams, pounds: round3(pounds),
      };
      if (!("key" in c.placement)) {
        lines.push({ ...base, category: null, categoryName: null, categoryWhy: c.placement.why, perLb: null, weightFee: null, plasticFee: null, componentFee: null, fee: null, rateSource: null, gap: c.placement.why });
        gaps.push(`${c.stockItem} (${c.shortId}) on ${s.sku}: ${c.placement.why}`);
        continue;
      }
      const why = c.placement.decidedBy ? `Picked by ${c.placement.decidedBy}: ${c.placement.why}` : c.placement.why;
      const rate = rates.get(c.placement.key);
      if (!rate) {
        const gap = `No ${state} rate for category ${c.placement.key} in the rates we hold.`;
        lines.push({ ...base, category: null, categoryName: null, categoryWhy: why, perLb: null, weightFee: null, plasticFee: null, componentFee: null, fee: null, rateSource: null, gap });
        gaps.push(`${c.stockItem} (${c.shortId}) on ${s.sku}: ${gap}`);
        continue;
      }
      // California charges three more fees on the plastic in a "with plastic
      // component" category. A plastic component, or one filed in a plastic
      // category (a laminate pouch), is plastic all through. Anything else
      // filed there, say board with a plastic window, has a plastic part the
      // spec doesn't weigh: we charge the base fee and name the gap.
      const weightFee = pounds * rate.perLb;
      const plasticCharged = rate.reusePerLb + rate.ppmfPerLb + rate.ppmfPerUnit > 0;
      const allPlastic = PLASTIC_MATERIALS.has(c.material) || /^P\d/.test(rate.key);
      const partial = plasticCharged && !allPlastic;
      const plasticFee = partial ? null : pounds * (rate.reusePerLb + rate.ppmfPerLb);
      const componentFee = partial ? null : shipped * rate.ppmfPerUnit;
      const gap = partial
        ? "California also charges on the plastic part of this item, and the spec doesn't say what the plastic weighs. Only the base fee is in. Ask the supplier for the plastic's weight."
        : null;
      if (gap) gaps.push(`${c.stockItem} (${c.shortId}) on ${s.sku}: ${gap}`);
      lines.push({
        ...base,
        category: rate.code,
        categoryName: rate.name,
        categoryWhy: why,
        perLb: rate.perLb,
        weightFee: round2(weightFee),
        plasticFee: plasticFee === null ? null : round2(plasticFee),
        componentFee: componentFee === null ? null : round2(componentFee),
        fee: round2(weightFee + (plasticFee ?? 0) + (componentFee ?? 0)),
        rateSource: `${rate.sourceTitle}, p. ${rate.sourcePage} (${rate.sourceUrl}), read ${rate.readOn}`,
        gap,
      });
    }
  }

  const pounds = lines.reduce((t, l) => t + l.pounds, 0);
  const priced = lines.filter((l) => l.fee !== null);
  const perPoundTotal = round2(priced.reduce((t, l) => t + (l.fee ?? 0), 0));
  const { flat, flatNote } = flatFee(pounds, tiers);
  return { state, lines, pounds: round3(pounds), poundsPriced: round3(priced.reduce((t, l) => t + l.pounds, 0)), perPoundTotal, flat, flatNote, gaps, skuGaps, unknownSkus, unpackedSkus };
}

/**
 * The flat tier for this weight. CAA prints tiers as "1 to 2.5", "2.5 to 5"
 * and so on without saying which side a boundary falls on; we put a boundary
 * in the higher tier, except 10 tons, which CAA says is still eligible.
 */
export function flatFee(pounds: number, tiers: Tier[]): Pick<StateEstimate, "flat" | "flatNote"> {
  if (tiers.length === 0) return { flat: null, flatNote: null };
  const unit = tiers[0].tonUnit;
  const tons = (pounds * GRAMS_PER_LB) / GRAMS_PER_TON[unit];
  const sorted = [...tiers].sort((a, b) => a.minTons - b.minTons);
  const top = sorted[sorted.length - 1];
  const tier = sorted.find((t) => tons >= t.minTons && (tons < t.maxTons || (t === top && tons <= t.maxTons)));
  const unitName = unit === "metric" ? "metric tons" : "short tons";
  if (tier) return { flat: { fee: tier.fee, tons: round3(tons), tonUnit: unit, tier }, flatNote: tier.condition };
  if (tons < sorted[0].minTons) {
    return { flat: null, flatNote: `${round3(tons)} ${unitName} is under the smallest flat tier (${sorted[0].minTons}). Check the exemptions in the checker before working out a fee.` };
  }
  return { flat: null, flatNote: `${round3(tons)} ${unitName} is over the ${top.maxTons}-ton limit for flat fees, so per-pound rates apply.` };
}
