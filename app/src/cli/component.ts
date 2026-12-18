// Shows which CAA category a component falls in for each state, and records
// what the rules need to decide it.
//   npm run component -- --component 1a2b3c4d
//   npm run component -- --component 1a2b3c4d --small no --clear yes --by "Raj" [--note "Measured the sample"]
//   npm run component -- --component 1a2b3c4d --state CA --category PF12N --by "Raj" --reason "Uncoated label stock, mixed paper"
//   npm run component -- --component 1a2b3c4d --state CA --clear-category --by "Raj"
// "Small" means two or more sides measure 2 inches or less. "Clear" is only
// asked for plastics CAA splits by colour. Facts describe the item, so they
// apply to every brand that uses the spec; a picked category is per state.
import { parseArgs } from "node:util";
import { pool, withTransaction } from "../db.ts";
import { commandLineActor, record } from "../audit.ts";
import { placeComponent } from "../fees/categories.ts";
import { categoryKeys, STATE_NAMES, STATES, type State } from "../fees/rate-data.ts";
import { FORMATS, MATERIALS, type Format, type Material } from "../shared/spec-options.ts";

const { values } = parseArgs({
  options: {
    component: { type: "string" },
    small: { type: "string" },
    clear: { type: "string" },
    note: { type: "string" },
    state: { type: "string" },
    category: { type: "string" },
    reason: { type: "string" },
    "clear-category": { type: "boolean", default: false },
    by: { type: "string" },
  },
});

const fail = (msg: string): never => { throw new Error(msg); };
const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([key]) => key === k)?.[1] ?? k;
const yesNo = (v: string | undefined, flag: string): boolean | undefined => {
  if (v === undefined) return undefined;
  if (/^(y|yes|true)$/i.test(v)) return true;
  if (/^(n|no|false)$/i.test(v)) return false;
  return fail(`--${flag} takes yes or no, not "${v}".`);
};

if (!values.component) {
  console.error("Usage: npm run component -- --component <short id> [--small yes|no] [--clear yes|no] [--state CA --category KEY --reason \"...\"] --by \"Name\"");
  process.exit(1);
}

try {
  const lines = await withTransaction(async (c) => {
    const prefix = values.component!.trim().toLowerCase();
    const found = await c.query(
      `select c.id, c.stock_item, c.material, c.format, c.weight_grams, s.name as supplier, r.brand_id
         from components c join suppliers s on s.id = c.supplier_id left join spec_requests r on r.id = c.request_id
        where c.id::text like $1 || '%'`,
      [prefix],
    );
    if (found.rowCount === 0) fail(`No component's id starts with "${prefix}". Run npm run specs to see the ids.`);
    if (found.rowCount! > 1) fail(`More than one component's id starts with "${prefix}". Give more of the id.`);
    const comp = found.rows[0];
    const out: string[] = [];

    const small = yesNo(values.small, "small");
    const clear = yesNo(values.clear, "clear");
    const changing = small !== undefined || clear !== undefined || values.category || values["clear-category"];
    if (changing && !values.by?.trim()) fail("Say who decided this with --by \"Name\", so the estimate can show it.");

    if (small !== undefined || clear !== undefined) {
      await c.query(
        `insert into component_facts (component_id, small_format, clear, set_by, note) values ($1, $2, $3, $4, $5)
         on conflict (component_id) do update set
           small_format = coalesce($2, component_facts.small_format), clear = coalesce($3, component_facts.clear),
           set_by = $4, note = coalesce($5, component_facts.note), set_at = now()`,
        [comp.id, small ?? null, clear ?? null, values.by!.trim(), values.note ?? null],
      );
      const said = [small !== undefined && `small format ${small ? "yes" : "no"}`, clear !== undefined && `clear ${clear ? "yes" : "no"}`].filter(Boolean).join(", ");
      out.push(`Recorded for "${comp.stock_item}": ${said}.`);
      await record(c, commandLineActor(values.by), {
        action: "component_facts_set", brandId: comp.brand_id, summary: `"${comp.stock_item}" (${comp.supplier}): ${said}`,
        details: { componentId: comp.id, small, clear, note: values.note ?? null },
      });
    }

    if (values.category || values["clear-category"]) {
      const state = values.state?.toUpperCase() as State;
      if (!STATES.includes(state)) fail(`Say which state with --state ${STATES.join(", ")}.`);
      if (values["clear-category"]) {
        await c.query("delete from component_categories where component_id = $1 and state = $2", [comp.id, state]);
        out.push(`Removed the picked ${STATE_NAMES[state]} category. The rules decide it again.`);
        await record(c, commandLineActor(values.by), {
          action: "category_cleared", brandId: comp.brand_id, summary: `"${comp.stock_item}": ${STATE_NAMES[state]} category left to the rules again`,
          details: { componentId: comp.id, state },
        });
      } else {
        const keys = categoryKeys(state);
        const key = keys.has(values.category!) ? values.category! : keys.has(values.category!.toUpperCase()) ? values.category!.toUpperCase() : null;
        if (!key) fail(`${STATE_NAMES[state]} has no category "${values.category}". Its categories are:\n${[...keys].map(([k, n]) => `  ${k}  ${n}`).join("\n")}`);
        if (!values.reason?.trim()) fail("Give the reason with --reason, in a sentence someone checking the filing would understand.");
        await c.query(
          `insert into component_categories (component_id, state, category_key, reason, decided_by) values ($1, $2, $3, $4, $5)
           on conflict (component_id, state) do update set category_key = $3, reason = $4, decided_by = $5, decided_at = now()`,
          [comp.id, state, key, values.reason!.trim(), values.by!.trim()],
        );
        out.push(`${STATE_NAMES[state]}: "${comp.stock_item}" is now ${key}, ${keys.get(key!)}.`);
        await record(c, commandLineActor(values.by), {
          action: "category_picked", brandId: comp.brand_id,
          summary: `"${comp.stock_item}": ${STATE_NAMES[state]} category ${key}, ${keys.get(key!)}. ${values.reason!.trim()}`,
          details: { componentId: comp.id, state, category: key, reason: values.reason!.trim() },
        });
      }
    }

    // Show where it lands now in each state.
    const f = (await c.query("select small_format, clear from component_facts where component_id = $1", [comp.id])).rows[0];
    const facts = { small: f?.small_format ?? null, clear: f?.clear ?? null };
    const picked = new Map((await c.query("select state, category_key, reason, decided_by from component_categories where component_id = $1", [comp.id])).rows.map((r) => [r.state, r]));
    out.push(`${comp.stock_item} from ${comp.supplier}: ${label(MATERIALS, comp.material)}, ${label(FORMATS, comp.format).toLowerCase()}, ${Number(comp.weight_grams)} g. Small format: ${facts.small === null ? "not answered" : facts.small ? "yes" : "no"}. Clear: ${facts.clear === null ? "not answered" : facts.clear ? "yes" : "no"}.`);
    for (const state of STATES) {
      const p = picked.get(state);
      if (p) { out.push(`  ${STATE_NAMES[state]}: ${p.category_key}, ${categoryKeys(state).get(p.category_key)} (picked by ${p.decided_by}: ${p.reason})`); continue; }
      const place = placeComponent(state, comp.material as Material, comp.format as Format, facts);
      out.push("key" in place
        ? `  ${STATE_NAMES[state]}: ${place.key}, ${categoryKeys(state).get(place.key)} (${place.why})`
        : `  ${STATE_NAMES[state]}: not decided. ${place.why}`);
    }
    return out;
  });
  console.log(lines.join("\n"));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
await pool.end();
