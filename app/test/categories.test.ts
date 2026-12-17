import { test } from "node:test";
import assert from "node:assert/strict";
import { placeComponent } from "../src/fees/categories.ts";
import { categoryKeys, FLAT_TIERS, RATES, SOURCES, STATES } from "../src/fees/rate-data.ts";
import { FORMATS, MATERIALS } from "../src/shared/spec-options.ts";

const answers = [null, true, false] as const;

test("every category the rules can pick has a rate in that state", () => {
  for (const state of STATES) {
    const keys = categoryKeys(state);
    for (const [m] of MATERIALS) for (const [f] of FORMATS) for (const small of answers) for (const clear of answers) {
      const p = placeComponent(state, m, f, { small, clear });
      if ("key" in p) assert.ok(keys.has(p.key), `${state} ${m} ${f} small=${small} clear=${clear} -> ${p.key} has no rate`);
      else assert.ok(p.why.length > 20, `${state} ${m} ${f}: the question needs words`);
    }
  }
});

test("small format is asked first, except for shipping boxes and mailers", () => {
  assert.deepEqual(placeComponent("CA", "glass", "jar", { small: null, clear: null }).hasOwnProperty("ask"), true);
  assert.equal((placeComponent("CA", "glass", "jar", { small: null, clear: null }) as { ask: string }).ask, "small");
  assert.deepEqual(placeComponent("OR", "corrugated", "shipper", { small: null, clear: null }), { key: "corrugated", why: "Corrugated cardboard" });
});

test("the sample brand's components land where we'd file them", () => {
  const no = { small: false, clear: null };
  assert.equal((placeComponent("CA", "glass", "jar", no) as { key: string }).key, "G1N");
  assert.equal((placeComponent("OR", "glass", "jar", no) as { key: string }).key, "glass-containers");
  assert.equal((placeComponent("CO", "glass", "jar", no) as { key: string }).key, "glass-containers");
  assert.equal((placeComponent("CA", "paperboard", "carton", no) as { key: string }).key, "PF10N");
  const clearPet = { small: false, clear: true };
  assert.equal((placeComponent("CA", "pet", "jar", clearPet) as { key: string }).key, "P1P");
  assert.equal((placeComponent("OR", "pet", "jar", clearPet) as { key: string }).key, "pet-bottles-clear");
  assert.equal((placeComponent("CO", "pet", "jar", clearPet) as { key: string }).key, "pet-bottles-clear");
});

test("clear is asked only where CAA splits by colour", () => {
  assert.equal((placeComponent("CA", "pet", "jar", { small: false, clear: null }) as { ask: string }).ask, "clear");
  assert.equal((placeComponent("CA", "pet", "tub", { small: false, clear: null }) as { key: string }).key, "P38P");
  assert.equal((placeComponent("CO", "pet", "tub", { small: false, clear: null }) as { ask: string }).ask, "clear");
  assert.equal((placeComponent("CA", "pp", "lid", { small: false, clear: null }) as { key: string }).key, "P41P");
});

test("small lids: Oregon has its own category for polyethylene and polypropylene caps", () => {
  const small = { small: true, clear: null };
  assert.equal((placeComponent("OR", "pp", "lid", small) as { key: string }).key, "plastic-small-caps");
  assert.equal((placeComponent("OR", "pet", "lid", small) as { key: string }).key, "plastic-small");
  assert.equal((placeComponent("CA", "pp", "lid", small) as { key: string }).key, "P47P");
  assert.equal((placeComponent("CO", "pp", "lid", small) as { key: string }).key, "plastic-small");
});

test("what the rules can't decide goes to a person", () => {
  const no = { small: false, clear: false };
  for (const m of ["ps", "other"] as const) assert.equal((placeComponent("CA", m, "tub", no) as { ask: string }).ask, "category");
  assert.equal((placeComponent("OR", "laminate", "pouch", no) as { ask: string }).ask, "category");
  assert.equal((placeComponent("CA", "laminate", "pouch", { small: null, clear: null }) as { key: string }).key, "P46P");
  assert.equal((placeComponent("CA", "paper", "label", no) as { ask: string }).ask, "category");
});

test("rate data: one row per state, category, year and date, each citing a known source and page", () => {
  const ids = new Set(SOURCES.map((s) => s.id));
  const seen = new Set<string>();
  for (const r of RATES) {
    const k = `${r.state} ${r.key} ${r.programYear} ${r.effectiveFrom}`;
    assert.ok(!seen.has(k), `duplicate ${k}`);
    seen.add(k);
    assert.ok(ids.has(r.sourceId), `${k}: unknown source ${r.sourceId}`);
    assert.ok(r.page >= 1 && r.name.length > 3, k);
    assert.equal(SOURCES.find((s) => s.id === r.sourceId)!.state, r.state, k);
    if (r.state === "CA") {
      assert.equal(r.code, `25_${r.key}`);
      assert.equal(Boolean(r.ppmfPerLb), r.key.endsWith("P"), `${k}: plastic fees go with the P categories only`);
    }
  }
  for (const s of SOURCES) assert.match(s.readOn, /^\d{4}-\d{2}-\d{2}$/);
  for (const t of FLAT_TIERS) assert.ok(ids.has(t.sourceId) && t.maxTons > t.minTons);
  // Counted from the PDFs on 17 Dec 2026: 95 California, 61 Colorado and 62 Oregon categories.
  assert.deepEqual(STATES.map((s) => RATES.filter((r) => r.state === s).length), [95, 61, 62]);
});
