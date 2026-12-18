// End to end, against a running `docker compose up`: real HTTP, the real
// database, and the real emails, read back from the mail catcher.
//   npm run test:e2e -w app                         (stack on port 3000, mail catcher on 8025)
//   E2E_BASE=http://localhost:3080 npm run test:e2e -w app
// It makes its own brand and people each run, named with the time, so it
// can run again on the same database. It needs the seeded staff account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const BASE = process.env.E2E_BASE ?? "http://localhost:3000";
const MAIL = process.env.E2E_MAIL ?? "http://localhost:8025";
const run = Date.now().toString(36);
const ownerEmail = `owner-${run}@example.test`;
const memberEmail = `member-${run}@example.test`;

interface Res { status: number; body: any; cookie: string | null }

async function call(path: string, opts: { method?: string; body?: unknown; cookie?: string | null; origin?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  const r = await fetch(BASE + path, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const set = r.headers.get("set-cookie");
  const text = await r.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* CSV or HTML */ }
  return { status: r.status, body, cookie: set ? set.split(";")[0] : null };
}

/** The newest email to an address that arrived after `since`. */
async function mailTo(address: string, since: number): Promise<{ subject: string; text: string }> {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json();
    const hit = (list.messages ?? []).find((m: { Created: string }) => Date.parse(m.Created) >= since - 1000);
    if (hit) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${hit.ID}`)).json();
      return { subject: m.Subject, text: m.Text };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No email to ${address} arrived`);
}

async function noMailTo(address: string): Promise<boolean> {
  await new Promise((r) => setTimeout(r, 1000));
  const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json();
  return (list.messages ?? []).length === 0;
}

async function signInWithCode(email: string): Promise<string> {
  const since = Date.now();
  await call("/api/auth/start", { method: "POST", body: { email } });
  const mail = await mailTo(email, since);
  const code = /code is (\d{6})/.exec(mail.subject)![1];
  const r = await call("/api/auth/code", { method: "POST", body: { email, code } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.cookie);
  return r.cookie!;
}

let staff = "";
let owner = "";
let member = "";
let brandId = "";
let quillCreekId = "";

test("staff sign in with the emailed code and set up a brand with an owner", async () => {
  staff = await signInWithCode("staff@example.test");
  const me = await call("/api/app/me", { cookie: staff });
  assert.equal(me.body.isStaff, true);
  quillCreekId = me.body.brands.find((b: { name: string }) => b.name === "Quill Creek Provisions").id;
  const b = await call("/api/app/brands", { method: "POST", cookie: staff, body: { name: `Test Brand ${run}` } });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  brandId = b.body.id;
  const since = Date.now();
  const add = await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: staff, body: { email: ownerEmail, role: "owner", name: "Test Owner" } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const invite = await mailTo(ownerEmail, since);
  assert.match(invite.subject, new RegExp(`added you to the packaging filings for Test Brand ${run}`));
});

test("the owner signs in with the emailed link, which works once", async () => {
  const since = Date.now();
  await call("/api/auth/start", { method: "POST", body: { email: ownerEmail } });
  const mail = await mailTo(ownerEmail, since);
  const token = decodeURIComponent(/sign-in\/link\?t=([^\s]+)/.exec(mail.text)![1]);
  const page = await call(`/sign-in/link?t=${encodeURIComponent(token)}`);
  assert.equal(page.status, 200, "opening the link only loads the page; it doesn't use the token");
  const first = await call("/api/auth/link", { method: "POST", body: { token } });
  assert.equal(first.status, 200);
  owner = first.cookie!;
  const again = await call("/api/auth/link", { method: "POST", body: { token } });
  assert.equal(again.status, 400);
  assert.match(again.body.message, /expired or was already used/);
});

test("the owner adds a member, who can read and upload but not manage people", async () => {
  const add = await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: owner, body: { email: memberEmail, role: "member" } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  member = await signInWithCode(memberEmail);
  assert.equal((await call(`/api/app/brands/${brandId}`, { cookie: member })).status, 200);
  const shopify = readFileSync(new URL("../sample/quill-creek-shopify-orders.csv", import.meta.url), "utf8");
  const up = await call(`/api/app/brands/${brandId}/sales`, { method: "POST", cookie: member, body: { fileName: "orders.csv", text: shopify } });
  assert.equal(up.status, 200, JSON.stringify(up.body).slice(0, 300));
  assert.equal(up.body.source, "Shopify");
  assert.ok(up.body.added > 500);
  const people = await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: member, body: { email: "x@example.test", role: "member" } });
  assert.equal(people.status, 403);
  assert.match(people.body.message, /Only the brand's owners/);
  assert.equal((await call("/api/app/brands", { cookie: member })).status, 403);
  const activity = await call(`/api/app/brands/${brandId}/activity`, { cookie: owner });
  assert.equal(activity.status, 200);
  const summaries = activity.body.events.map((e: { summary: string }) => e.summary);
  assert.ok(summaries.some((x: string) => /^Imported a Shopify file \(orders\.csv\)/.test(x)), summaries.join(" | "));
  assert.ok(summaries.includes(`Added ${memberEmail} as a member`));
  assert.ok(activity.body.alerts.every((a: { audience: string }) => a.audience === "brand"), "owners never see staff alerts");
  const csv = await call(`/api/app/brands/${brandId}/estimate.csv`, { cookie: member });
  assert.equal(csv.status, 200);
  assert.match(csv.body, /^State,SKU,Product/);
});

test("people can't see brands they aren't part of, and can't tell they exist", async () => {
  const other = await call(`/api/app/brands/${quillCreekId}`, { cookie: owner });
  const made_up = await call("/api/app/brands/99999999-9999-9999-9999-999999999999", { cookie: owner });
  assert.equal(other.status, 404);
  assert.deepEqual(other.body, made_up.body);
  assert.equal((await call(`/api/app/brands/${quillCreekId}/sales`, { method: "POST", cookie: member, body: { text: "x" } })).status, 404);
});

test("removing someone cuts their access on their next request", async () => {
  const people = (await call(`/api/app/brands/${brandId}/people`, { cookie: owner })).body.people;
  const m = people.find((p: { email: string }) => p.email === memberEmail);
  const del = await call(`/api/app/brands/${brandId}/people/${m.id}`, { method: "DELETE", cookie: owner });
  assert.equal(del.status, 200);
  assert.equal((await call(`/api/app/brands/${brandId}`, { cookie: member })).status, 404);
  const ownerRow = people.find((p: { email: string }) => p.email === ownerEmail);
  const last = await call(`/api/app/brands/${brandId}/people/${ownerRow.id}`, { method: "DELETE", cookie: staff });
  assert.equal(last.status, 409, "the only owner can't be removed");
});

test("wrong codes run out, and an unknown address gets the same answer and no email", async () => {
  const since = Date.now();
  await call("/api/auth/start", { method: "POST", body: { email: ownerEmail } });
  await mailTo(ownerEmail, since);
  let last: Res | null = null;
  for (let i = 0; i < 5; i++) last = await call("/api/auth/code", { method: "POST", body: { email: ownerEmail, code: "000000" } });
  assert.match(last!.body.message, /Too many wrong codes/);
  const nobody = `nobody-${run}@example.test`;
  const known = await call("/api/auth/start", { method: "POST", body: { email: ownerEmail } });
  const unknown = await call("/api/auth/start", { method: "POST", body: { email: nobody } });
  assert.deepEqual(unknown.body, known.body);
  assert.ok(await noMailTo(nobody));
});

test("a change sent from another website is refused, and signing out ends the session", async () => {
  const cross = await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: owner, origin: "https://evil.example", body: { email: "x@example.test", role: "owner" } });
  assert.equal(cross.status, 403);
  const out = await call("/api/auth/sign-out", { method: "POST", cookie: owner, body: {} });
  assert.match(out.cookie ?? "", /^session=$/);
  assert.equal((await call("/api/app/me", { cookie: owner })).status, 401);
});

test("billing: staff set the price, an owner asks to pay, staff record it, members can only look", async () => {
  owner = await signInWithCode(ownerEmail);
  const mem2 = `member2-${run}@example.test`;
  await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: owner, body: { email: mem2, role: "member" } });
  const m2 = await signInWithCode(mem2);

  assert.equal((await call(`/api/app/brands/${brandId}/billing/quote`, { method: "POST", cookie: owner, body: { price: "1500", deposit: "500" } })).status, 403);
  const quote = await call(`/api/app/brands/${brandId}/billing/quote`, { method: "POST", cookie: staff, body: { price: "1,500", deposit: "500" } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));

  const memberAsk = await call(`/api/app/brands/${brandId}/billing/request`, { method: "POST", cookie: m2, body: {} });
  assert.equal(memberAsk.status, 403);
  assert.match(memberAsk.body.message, /Only the brand's owners/);

  const since = Date.now();
  const ask = await call(`/api/app/brands/${brandId}/billing/request`, { method: "POST", cookie: owner, body: {} });
  assert.equal(ask.status, 200, JSON.stringify(ask.body));
  assert.match((await mailTo("staff@example.test", since)).subject, new RegExp(`Test Brand ${run} wants to pay the \\$500 deposit`));
  assert.equal((await call(`/api/app/brands/${brandId}/billing/request`, { method: "POST", cookie: owner, body: {} })).status, 409, "one open request at a time");

  assert.equal((await call(`/api/app/brands/${brandId}/billing/payments`, { method: "POST", cookie: owner, body: { kind: "deposit", amount: "500", method: "card" } })).status, 403);
  const since2 = Date.now();
  const rec = await call(`/api/app/brands/${brandId}/billing/payments`, { method: "POST", cookie: staff, body: { kind: "deposit", amount: "500", method: "card, by payment link", reference: "test" } });
  assert.equal(rec.status, 200, JSON.stringify(rec.body));
  assert.match((await mailTo(ownerEmail, since2)).text, /\$1,000 is left to pay/);

  const view = await call(`/api/app/brands/${brandId}/billing`, { cookie: m2 });
  assert.equal(view.body.standing.dueCents, 100_000);
  assert.equal(view.body.canPay, false);
  assert.equal(view.body.payments.length, 1, "the request was settled, not duplicated");
  assert.equal(view.body.payments[0].status, "paid");
});

test("reports: a member downloads a state's file, and the download is on record", async () => {
  const mem3 = `member3-${run}@example.test`;
  await call(`/api/app/brands/${brandId}/people`, { method: "POST", cookie: owner, body: { email: mem3, role: "member" } });
  const m3 = await signInWithCode(mem3);
  const list = await call(`/api/app/brands/${brandId}/reports`, { cookie: m3 });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.reports.map((r: { state: string }) => r.state), ["CA", "CO", "OR"]);
  const file = await call(`/api/app/brands/${brandId}/reports/ca/csv`, { cookie: m3 });
  assert.equal(file.status, 200);
  assert.match(file.body, /^Producer,Test Brand /);
  assert.equal((await call(`/api/app/brands/${brandId}/reports/wa/csv`, { cookie: m3 })).status, 404);
  assert.equal((await call(`/api/app/brands/${quillCreekId}/reports/ca/csv`, { cookie: m3 })).status, 404);
  const activity = await call(`/api/app/brands/${brandId}/activity`, { cookie: owner });
  assert.ok(activity.body.events.some((e: { summary: string; actor: string }) => e.actor.includes(mem3) && /California supply report/.test(e.summary)));
});

let signedUp = "";
let signedUpId = "";
const founderEmail = `founder-${run}@example.test`;

test("a brand sets itself up; the brand is only made once the address is proven", async () => {
  const name = `Signed Up ${run}`;
  const since = Date.now();
  const start = await call("/api/auth/sign-up", { method: "POST", body: { brand: name, name: "Fran Founder", email: founderEmail } });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const before = await call("/api/app/brands", { cookie: staff });
  assert.ok(!before.body.brands.some((b: { name: string }) => b.name === name), "no brand until the email is used");
  const mail = await mailTo(founderEmail, since);
  const code = new RegExp(`set up ${name} is (\\d{6})`).exec(mail.subject)![1];
  const r = await call("/api/auth/code", { method: "POST", body: { email: founderEmail, code } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  signedUp = r.cookie!;
  const me = await call("/api/app/me", { cookie: signedUp });
  assert.deepEqual(me.body.brands.map((b: { name: string; role: string }) => [b.name, b.role]), [[name, "owner"]]);
  signedUpId = me.body.brands[0].id;
  const taken = await call("/api/auth/sign-up", { method: "POST", body: { brand: name.toUpperCase(), email: `someone-${run}@example.test` } });
  assert.equal(taken.status, 409);
  assert.match(taken.body.message, /already has an account/);
  const activity = await call(`/api/app/brands/${signedUpId}/activity`, { cookie: staff });
  assert.ok(activity.body.events.some((e: { summary: string }) => e.summary === `${founderEmail} set up ${name} and is its owner`));
});

test("a brand staff add with an owner's email invites that owner", async () => {
  const contact = `contact-${run}@example.test`;
  const since = Date.now();
  const b = await call("/api/app/brands", { method: "POST", cookie: staff, body: { name: `Staff Added ${run}`, contactName: "Cam Contact", contactEmail: contact } });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.match(b.body.message, /emailed .* to sign in as its owner/);
  const invite = await mailTo(contact, since);
  assert.match(invite.subject, /added you to the packaging filings/);
  const c = await signInWithCode(contact);
  const me = await call("/api/app/me", { cookie: c });
  assert.deepEqual(me.body.brands.map((x: { id: string; role: string }) => [x.id, x.role]), [[b.body.id, "owner"]]);
});

test("the new brand lists its products, asks a supplier, and links what comes back", async () => {
  const base = `/api/app/brands/${signedUpId}`;
  const shopify = readFileSync(new URL("../sample/quill-creek-shopify-orders.csv", import.meta.url), "utf8");
  assert.equal((await call(`${base}/sales`, { method: "POST", cookie: signedUp, body: { fileName: "orders.csv", text: shopify } })).status, 200);
  const before = await call(`${base}/packaging`, { cookie: signedUp });
  const almond = before.body.unlisted.find((u: { code: string }) => u.code === "QC-AB-10");
  assert.equal(almond?.name, "Almond Butter, 10 oz jar", "names come from the sales file");

  const added = await call(`${base}/skus`, { method: "POST", cookie: signedUp, body: { text: "SKU, Name\nQC-AB-10, Almond Butter, 10 oz jar\nQC-PB-16\tPeanut Butter, 16 oz jar" } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.added, 2);

  const supplierEmail = `jars-${run}@example.test`;
  const since = Date.now();
  const ask = await call(`${base}/spec-requests`, {
    method: "POST", cookie: signedUp,
    body: { supplier: `Jar Works ${run}`, email: supplierEmail, items: "10 oz glass jar\n63 mm metal lug lid", note: "Thanks!" },
  });
  assert.equal(ask.status, 200, JSON.stringify(ask.body));
  const mail = await mailTo(supplierEmail, since);
  assert.match(mail.subject, /needs the weight and material of packaging it buys from you/);
  const token = /\/spec\/([A-Za-z0-9_-]+)/.exec(mail.text)![1];
  assert.match(mail.text, /- 10 oz glass jar\r?\n- 63 mm metal lug lid/);

  const form = await call(`/api/spec-requests/${token}`);
  assert.equal(form.status, 200);
  const answeredAt = Date.now();
  const sent = await call(`/api/spec-requests/${token}/components`, {
    method: "POST",
    body: {
      name: "Pat Jars", email: supplierEmail,
      components: [
        { stockItem: "10 oz glass jar", supplierCode: "GJ-10", format: "jar", material: "glass", weightGrams: 210, recycledPct: 30, notes: "", shareScope: "requesting_brand" },
        { stockItem: "63 mm metal lug lid", supplierCode: "", format: "lid", material: "steel", weightGrams: 9, recycledPct: 0, notes: "", shareScope: "any_buyer" },
      ],
    },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const arrived = await mailTo(founderEmail, answeredAt);
  assert.equal(arrived.subject, `Jar Works ${run} sent the packaging details for Signed Up ${run}`);
  assert.match(arrived.text, /\/app\/brands\/[0-9a-f-]+\/packaging/);

  const after = await call(`${base}/packaging`, { cookie: signedUp });
  assert.equal(after.body.waiting.length, 0);
  const jar = after.body.specs.find((s: { item: string }) => s.item === "10 oz glass jar");
  const lid = after.body.specs.find((s: { item: string }) => s.item === "63 mm metal lug lid");
  for (const sp of [jar, lid]) {
    const l = await call(`${base}/specs/${sp.id}/link`, { method: "POST", cookie: signedUp, body: { skus: ["QC-AB-10"], units: 1 } });
    assert.equal(l.status, 200, JSON.stringify(l.body));
  }
  // Another brand's people can't touch this brand's specs, and can't tell it has any.
  assert.equal((await call(`/api/app/brands/${brandId}/specs/${jar.id}/link`, { method: "POST", cookie: owner, body: { skus: ["QC-AB-10"] } })).status, 404);

  const est = await call(base, { cookie: signedUp });
  const ca = est.body.estimate.states.find((s: { state: string }) => s.state === "CA");
  const lines = ca.lines.filter((l: { sku: string }) => l.sku === "QC-AB-10");
  assert.deepEqual(lines.map((l: { component: string }) => l.component).sort(), ["10 oz glass jar", "63 mm metal lug lid"]);
  const events = (await call(`${base}/activity`, { cookie: signedUp })).body.events.map((e: { summary: string }) => e.summary);
  assert.ok(events.some((x: string) => x.startsWith(`Asked Jar Works ${run} for specs`)));
  assert.ok(events.some((x: string) => x === `QC-AB-10 now uses 1 x "10 oz glass jar" (Jar Works ${run})`));
});

test("staff answer the questions the rules leave open, and settle look-alike orders", async () => {
  const base = `/api/app/brands/${signedUpId}`;
  assert.equal((await call(`${base}/review`, { cookie: signedUp })).status, 403, "owners can't open our calls");
  const review = await call(`${base}/review`, { cookie: staff });
  assert.equal(review.status, 200, JSON.stringify(review.body).slice(0, 300));
  const jar = review.body.components.find((c: { item: string }) => c.item === "10 oz glass jar");
  assert.ok(jar.states.every((s: { ask?: string }) => s.ask === "small"), "a jar needs the small-format answer first");
  const facts = await call(`${base}/components/${jar.id}/facts`, { method: "POST", cookie: staff, body: { small: false } });
  assert.equal(facts.status, 200, JSON.stringify(facts.body));
  const after = (await call(`${base}/review`, { cookie: staff })).body.components.find((c: { id: string }) => c.id === jar.id);
  assert.ok(after.states.every((s: { key?: string }) => s.key), JSON.stringify(after.states));

  const pick = await call(`${base}/components/${jar.id}/category`, { method: "POST", cookie: staff, body: { state: "CO", key: after.states.find((s: { state: string }) => s.state === "CO").key, reason: "Checked the sample jar" } });
  assert.equal(pick.status, 200, JSON.stringify(pick.body));
  const picked = (await call(`${base}/review`, { cookie: staff })).body.components.find((c: { id: string }) => c.id === jar.id);
  assert.match(picked.states.find((s: { state: string }) => s.state === "CO").pickedBy, /\S/);
  const cleared = await call(`${base}/components/${jar.id}/category`, { method: "POST", cookie: staff, body: { state: "CO", clear: true } });
  assert.match(cleared.body.message, /The rules decide it again/);
  // A component on another brand's products can't be decided from this brand's page.
  const other = (await call(`/api/app/brands/${quillCreekId}/review`, { cookie: staff })).body;
  const theirs = other.components[0];
  assert.equal((await call(`${base}/components/${theirs.id}/facts`, { method: "POST", cookie: staff, body: { small: true } })).status, 404);

  if (other.duplicates.length > 0) {
    const d = other.duplicates[0];
    const settle = await call(`/api/app/brands/${quillCreekId}/matches`, { method: "POST", cookie: staff, body: { a: d.a, b: d.b, same: false, reason: "Two pallets, two invoices" } });
    assert.equal(settle.status, 200, JSON.stringify(settle.body));
    const again = (await call(`/api/app/brands/${quillCreekId}/review`, { cookie: staff })).body;
    assert.equal(again.duplicates.length, other.duplicates.length - 1);
    assert.ok(again.decided.some((m: { reason: string }) => m.reason === "Two pallets, two invoices"));
  }
});
