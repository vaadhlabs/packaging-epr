// Gathers what an estimate needs from the database and hands it to calc.ts.
//
// Timing, from CAA's 21 Oct 2026 fee-setting webinar (p. 33): a calendar
// year's sales are reported on 31 May of the next year and set the fees for
// the year after that. "Data Year 2026 → Report Year 2027 → Program
// (Fees/Dues) Year 2028". CAA publishes a program year's rates the October
// before (the 2027 schedules are dated 1 Oct 2026), so for most of the year
// the rates that will apply don't exist yet. We then use the latest program
// year we hold and say so.
import type pg from "pg";
import { placeComponent } from "./categories.ts";
import { estimateState, rateInForce, type PackedComponent, type Rate, type SoldSku, type StateEstimate, type Tier } from "./calc.ts";
import { STATE_NAMES, STATES, type State } from "./rate-data.ts";
import type { Format, Material } from "../shared/spec-options.ts";

type Db = pg.Pool | pg.PoolClient;

export interface Estimate {
  brand: string;
  dataYear: number;
  programYear: number;
  asOf: string;
  /** Spec requests still open: whatever those suppliers make is missing from every state. */
  waitingOn: string[];
  states: (StateEstimate & { ratesYear: number | null; ratesNote: string | null; sourceNotes: string[] })[];
}

/** The data year of the next 31 May report: last year until 31 May, this year after. */
export function nextReportDataYear(today: Date): number {
  const y = today.getUTCFullYear();
  const deadline = Date.UTC(y, 4, 31, 23, 59, 59);
  return today.getTime() <= deadline ? y - 1 : y;
}

export async function buildEstimate(db: Db, brand: { id: string; name: string }, dataYear: number, asOf: string): Promise<Estimate> {
  const programYear = dataYear + 2;
  const packaging = await packagingFor(db, brand.id);
  const states: Estimate["states"] = [];

  for (const state of STATES) {
    const yr = await db.query<{ y: number | null }>(
      `select max(program_year) as y from fee_rates
        where state = $1 and program_year <= $2 and effective_from <= $3 and (effective_to is null or effective_to > $3)`,
      [state, programYear, asOf],
    );
    const ratesYear = yr.rows[0].y;
    const rates = ratesYear === null ? new Map<string, Rate>() : await ratesFor(db, state, ratesYear, asOf);
    const tiers = ratesYear === null ? [] : await tiersFor(db, state, ratesYear, asOf);
    const sold = await soldIn(db, brand.id, state, dataYear);
    const placed = new Map<string, PackedComponent[]>();
    for (const [sku, comps] of packaging) {
      placed.set(sku, comps.map((c) => ({ ...c, placement: c.overrides.get(state) ?? placeComponent(state, c.material as Material, c.format as Format, c.facts) })));
    }
    const est = estimateState(state, sold, placed, rates, tiers);
    const ratesNote =
      ratesYear === null
        ? `We hold no ${STATE_NAMES[state]} rates published by ${asOf}.`
        : ratesYear < programYear
          ? `${dataYear} sales set the ${programYear} fees. CAA hasn't published ${programYear} rates yet, so this uses the ${ratesYear} rates, the latest we hold.`
          : null;
    const sourceNotes = ratesYear === null ? [] : (await db.query(
      "select note from fee_sources where state = $1 and program_year = $2 and note is not null", [state, ratesYear],
    )).rows.map((r) => r.note as string);
    states.push({ ...est, ratesYear, ratesNote, sourceNotes });
  }
  const open = await db.query(
    `select s.name, r.items, floor(extract(epoch from now() - r.sent_at) / 86400)::int as days
       from spec_requests r join suppliers s on s.id = r.supplier_id
      where r.brand_id = $1 and r.answered_at is null order by r.sent_at`,
    [brand.id],
  );
  const waitingOn = open.rows.map((r) => `${r.name}: ${(r.items as string[]).join("; ")} (asked ${r.days === 1 ? "1 day" : `${r.days} days`} ago)`);
  return { brand: brand.name, dataYear, programYear, asOf, waitingOn, states };
}

async function ratesFor(db: Db, state: State, year: number, asOf: string): Promise<Map<string, Rate>> {
  const r = await db.query(
    `select r.*, s.title, s.url, s.read_on from fee_rates r join fee_sources s on s.id = r.source_id
      where r.state = $1 and r.program_year = $2`,
    [state, year],
  );
  const byKey = new Map<string, Rate[]>();
  for (const row of r.rows) {
    const rate: Rate = {
      id: row.id, state, key: row.category_key, code: row.category_code, name: row.category_name, programYear: row.program_year,
      perLb: Number(row.per_lb), reusePerLb: Number(row.reuse_per_lb), ppmfPerLb: Number(row.ppmf_per_lb), ppmfPerUnit: Number(row.ppmf_per_unit),
      sourceTitle: row.title, sourceUrl: row.url, sourcePage: row.source_page, readOn: isoDate(row.read_on),
      effectiveFrom: isoDate(row.effective_from), effectiveTo: row.effective_to ? isoDate(row.effective_to) : null,
    };
    byKey.set(rate.key, [...(byKey.get(rate.key) ?? []), rate]);
  }
  const out = new Map<string, Rate>();
  for (const [key, rows] of byKey) {
    const hit = rateInForce(rows, asOf);
    if (hit) out.set(key, hit);
  }
  return out;
}

async function tiersFor(db: Db, state: State, year: number, asOf: string): Promise<Tier[]> {
  const r = await db.query(
    `select t.*, s.title, s.url from flat_fee_tiers t join fee_sources s on s.id = t.source_id
      where t.state = $1 and t.program_year = $2 and t.effective_from <= $3 and (t.effective_to is null or t.effective_to > $3)`,
    [state, year, asOf],
  );
  return r.rows.map((row) => ({
    tonUnit: row.ton_unit, minTons: Number(row.min_tons), maxTons: Number(row.max_tons), fee: Number(row.fee),
    condition: row.condition, sourceTitle: row.title, sourceUrl: row.url, sourcePage: row.source_page,
  }));
}

async function soldIn(db: Db, brandId: string, state: State, year: number): Promise<SoldSku[]> {
  const r = await db.query(
    `select sl.sku_code, k.name, sum(sl.quantity)::int as units, count(*)::int as lines
       from sales_lines sl left join skus k on k.brand_id = sl.brand_id and k.code = sl.sku_code
      where sl.brand_id = $1 and sl.ship_state = $2 and sl.ordered_on >= make_date($3, 1, 1) and sl.ordered_on < make_date($3 + 1, 1, 1) -- copy-ok: SQL, never shown to anyone
      group by sl.sku_code, k.name order by sl.sku_code`,
    [brandId, state, year],
  );
  return r.rows.map((row) => ({ sku: row.sku_code, name: row.name, units: row.units, orderLines: row.lines }));
}

type Packed = Omit<PackedComponent, "placement"> & {
  format: string;
  facts: { small: boolean | null; clear: boolean | null };
  overrides: Map<State, PackedComponent["placement"]>;
};

async function packagingFor(db: Db, brandId: string): Promise<Map<string, Packed[]>> {
  const r = await db.query(
    `select k.code, sc.units_per_sku, c.id, c.stock_item, c.material, c.format, c.weight_grams,
            c.submitted_by_name, c.submitted_at, s.name as supplier, f.small_format, f.clear
       from skus k
       join sku_components sc on sc.sku_id = k.id
       join components c on c.id = sc.component_id
       join suppliers s on s.id = c.supplier_id
       left join component_facts f on f.component_id = c.id
      where k.brand_id = $1 order by k.code, c.stock_item`,
    [brandId],
  );
  const overrides = await db.query(
    `select cc.* from component_categories cc
      where cc.component_id in (select sc.component_id from sku_components sc join skus k on k.id = sc.sku_id where k.brand_id = $1)`,
    [brandId],
  );
  const byComponent = new Map<string, Map<State, PackedComponent["placement"]>>();
  for (const o of overrides.rows) {
    const m = byComponent.get(o.component_id) ?? new Map();
    m.set(o.state, { key: o.category_key, why: o.reason, decidedBy: o.decided_by });
    byComponent.set(o.component_id, m);
  }
  const out = new Map<string, Packed[]>();
  for (const row of r.rows) {
    const p: Packed = {
      componentId: row.id, shortId: row.id.slice(0, 8), stockItem: row.stock_item, supplier: row.supplier,
      material: row.material, format: row.format, weightGrams: Number(row.weight_grams), unitsPerSku: row.units_per_sku,
      specFrom: `${row.submitted_by_name} at ${row.supplier}, ${isoDate(row.submitted_at)}`,
      facts: { small: row.small_format, clear: row.clear },
      overrides: byComponent.get(row.id) ?? new Map(),
    };
    out.set(row.code, [...(out.get(row.code) ?? []), p]);
  }
  return out;
}

function isoDate(d: Date | string): string {
  return typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10);
}
