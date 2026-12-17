// Puts the rates in rate-data.ts into the database. Runs on every start and
// is safe to repeat: a row already loaded is left alone. When a newer row for
// the same state, category and program year arrives (CAA revised a schedule),
// the older row gets an effective_to so it stops being the rate in force,
// but it stays, so an estimate can be rerun as of an earlier day.
import { pool, withTransaction } from "../db.ts";
import { FLAT_TIERS, RATES, SOURCES } from "./rate-data.ts";

export async function loadRates(): Promise<{ added: number; closed: number }> {
  return withTransaction(async (c) => {
    for (const s of SOURCES) {
      await c.query(
        `insert into fee_sources (id, state, program_year, title, url, published_on, read_on, note)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (id) do update set title = excluded.title, url = excluded.url,
           published_on = excluded.published_on, read_on = excluded.read_on, note = excluded.note`,
        [s.id, s.state, s.programYear, s.title, s.url, s.publishedOn, s.readOn, s.note ?? null],
      );
    }
    let added = 0;
    for (const r of RATES) {
      const res = await c.query(
        `insert into fee_rates (state, category_key, category_code, category_name, program_year, per_lb,
           reuse_per_lb, ppmf_per_lb, ppmf_per_unit, source_id, source_page, effective_from)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         on conflict (state, category_key, program_year, effective_from) do nothing`,
        [r.state, r.key, r.code ?? null, r.name, r.programYear, r.perLb, r.reusePerLb ?? 0, r.ppmfPerLb ?? 0,
          r.ppmfPerUnit ?? 0, r.sourceId, r.page, r.effectiveFrom],
      );
      added += res.rowCount ?? 0;
    }
    for (const t of FLAT_TIERS) {
      const res = await c.query(
        `insert into flat_fee_tiers (state, program_year, ton_unit, min_tons, max_tons, fee, condition, source_id, source_page, effective_from)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (state, program_year, min_tons, effective_from) do nothing`,
        [t.state, t.programYear, t.tonUnit, t.minTons, t.maxTons, t.fee, t.condition ?? null, t.sourceId, t.page, t.effectiveFrom],
      );
      added += res.rowCount ?? 0;
    }
    // Close each row that a later row for the same category and year replaces.
    const closed = await c.query(
      `update fee_rates r set effective_to = n.next_from
         from (select id, lead(effective_from) over (partition by state, category_key, program_year order by effective_from) as next_from
                 from fee_rates) n
        where n.id = r.id and n.next_from is not null and r.effective_to is distinct from n.next_from`,
    );
    const closedTiers = await c.query(
      `update flat_fee_tiers t set effective_to = n.next_from
         from (select id, lead(effective_from) over (partition by state, program_year, min_tons order by effective_from) as next_from
                 from flat_fee_tiers) n
        where n.id = t.id and n.next_from is not null and t.effective_to is distinct from n.next_from`,
    );
    return { added, closed: (closed.rowCount ?? 0) + (closedTiers.rowCount ?? 0) };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { added, closed } = await loadRates();
  console.log(`rates: ${added} new rate rows loaded${closed ? `, ${closed} older rows closed` : ""}`);
  await pool.end();
}
