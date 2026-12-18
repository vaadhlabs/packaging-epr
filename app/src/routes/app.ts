// The signed-in API behind the brand and staff screens. Every route is in
// APP_ROUTES with the access rule it needs (auth/policy.ts); registerApp
// checks the rule before the handler runs, so a handler can't forget to.
// test/routes.test.ts holds every route to that.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { pool, withTransaction } from "../db.ts";
import { decide, mayGrant, type Access, type Role, type Viewer } from "../auth/policy.ts";
import { viewerFor } from "../auth/service.ts";
import { normaliseEmail } from "../auth/tokens.ts";
import { sessionToken } from "./auth.ts";
import type { Mailer } from "../mail/mailer.ts";
import { inviteEmail } from "../mail/messages.ts";
import { buildEstimate, nextReportDataYear } from "../fees/estimate.ts";
import { estimateCsv } from "../fees/report.ts";
import { detectSource, SOURCE_NAMES, type ParsedSales, type SalesSource } from "../sales/common.ts";
import { parseShopifyOrders } from "../sales/shopify.ts";
import { parseAmazonOrders } from "../sales/amazon.ts";
import { parseWholesaleOrders } from "../sales/wholesale.ts";
import { importSales } from "../sales/import.ts";
import { FORMATS, MATERIALS } from "../shared/spec-options.ts";
import { personActor, record } from "../audit.ts";
import { salesEvent } from "../sales/import.ts";
import { dollars, standing, toCents, type Payment } from "../billing/ledger.ts";
import { recordPayment, type PaymentProvider } from "../billing/provider.ts";
import { REPORT_LAYOUT, supplyCsv, supplyReport } from "../reports/supply.ts";
import { STATES, STATE_NAMES, type State } from "../fees/rate-data.ts";
import { paymentReceived, paymentRequestedToOwner, paymentRequestedToStaff, specRequestEmail } from "../mail/messages.ts";
import { linkSpec, readSkuList, Refusal, removeSku, requestSpecs, saveSkus, unlinkSpec } from "../packaging/actions.ts";
import { usableSpecs } from "../brand-specs.ts";
import { clearCategory, decideMatch, pickCategory, setFacts, stateOf } from "../packaging/decisions.ts";
import { placeComponent } from "../fees/categories.ts";
import { categoryKeys } from "../fees/rate-data.ts";
import { countedSales } from "../fees/estimate.ts";
import { orderName } from "../sales/count-once.ts";

export interface AppDeps {
  baseUrl: string;
  mailer: Mailer;
  payments: PaymentProvider;
}

type Req = FastifyRequest<{ Params: Record<string, string>; Body: Record<string, unknown> }>;
type Handler = (req: Req, reply: FastifyReply, viewer: Viewer, deps: AppDeps) => Promise<unknown>;

export interface AppRoute {
  method: "GET" | "POST" | "DELETE";
  url: string;
  access: Access;
  bodyLimit?: number;
  handler: Handler;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FORBIDDEN: Partial<Record<Access, string>> = {
  staff: "Only our staff can open this.",
  "brand:staff": "Only our staff can do this.",
  "brand:people": "Only the brand's owners can change who has access.",
  "brand:owner": "Only the brand's owners can do this.",
};
const NO_BRAND = "There's no brand here that you can see. If someone invited you, sign in with the address their email went to.";
const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([key]) => key === k)?.[1] ?? k;
const READERS: Record<SalesSource, (text: string) => ParsedSales> = {
  shopify: parseShopifyOrders, amazon: parseAmazonOrders, wholesale: parseWholesaleOrders,
};

async function brandName(id: string): Promise<string | null> {
  return (await pool.query("select name from brands where id = $1", [id])).rows[0]?.name ?? null;
}

async function billingFor(brandId: string) {
  const q = (await pool.query("select price_cents, deposit_cents, note, set_by, set_at from quotes where brand_id = $1", [brandId])).rows[0];
  const payments = (await pool.query(
    `select p.id, p.kind, p.amount_cents, p.status, p.method, p.reference, p.requested_at, p.paid_at, p.recorded_by,
            coalesce(u.name, u.email) as requested_by
       from payments p left join users u on u.id = p.requested_by where p.brand_id = $1 order by p.requested_at`,
    [brandId],
  )).rows;
  const quote = q ? { priceCents: q.price_cents, depositCents: q.deposit_cents, note: q.note, setBy: q.set_by, setAt: q.set_at } : null;
  const ledger = payments.map((p): Payment => ({ kind: p.kind, amountCents: p.amount_cents, status: p.status }));
  return { quote, payments, standing: standing(quote, ledger) };
}

async function ownerEmails(brandId: string): Promise<string[]> {
  return (await pool.query("select u.email from memberships m join users u on u.id = m.user_id where m.brand_id = $1 and m.role = 'owner'", [brandId])).rows.map((r) => r.email);
}

export const APP_ROUTES: AppRoute[] = [
  {
    method: "GET", url: "/api/app/me", access: "signed-in",
    handler: async (_req, _reply, v) => {
      const brands = v.isStaff
        ? (await pool.query("select id, name from brands order by name")).rows.map((b) => ({ ...b, role: "staff" }))
        : (await pool.query(
            "select b.id, b.name, m.role from memberships m join brands b on b.id = m.brand_id where m.user_id = $1 order by b.name",
            [v.userId],
          )).rows;
      return { email: v.email, name: v.name, isStaff: v.isStaff, brands };
    },
  },
  {
    method: "GET", url: "/api/app/brands", access: "staff",
    handler: async () => ({
      brands: (await pool.query(
        `select b.id, b.name, b.contact_name, b.contact_email,
                (select count(*)::int from skus where brand_id = b.id) as skus,
                (select count(*)::int from memberships where brand_id = b.id) as people,
                (select count(*)::int from spec_requests where brand_id = b.id and answered_at is null) as open_requests,
                (select max(imported_at) from sales_imports where brand_id = b.id) as last_import,
                (select count(*)::int from alerts where brand_id = b.id and resolved_at is null) as open_alerts
           from brands b order by b.name`,
      )).rows,
    }),
  },
  {
    method: "POST", url: "/api/app/brands", access: "staff",
    handler: async (req, reply, v, deps) => {
      const name = typeof req.body?.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
      if (!name) return reply.code(400).send({ message: "Give the brand's name as it trades." });
      const contactName = str(req.body?.contactName);
      const contactEmail = normaliseEmail(req.body?.contactEmail);
      if (req.body?.contactEmail && !contactEmail) return reply.code(400).send({ message: "That contact email doesn't look like an address. Check it, or leave it empty." });
      const created = await withTransaction(async (c) => {
        if ((await c.query("select 1 from brands where lower(name) = lower($1)", [name])).rowCount) return null;
        const r = await c.query(
          "insert into brands (name, contact_name, contact_email) values ($1, $2, $3) returning id, name",
          [name, contactName, contactEmail],
        );
        const brandId = r.rows[0].id;
        await record(c, personActor(v), { action: "brand_added", brandId, summary: `Added ${name}` });
        // The contact is the brand's first owner, so they can sign in and
        // bring in everyone else themselves.
        if (contactEmail) {
          const user = (await c.query(
            "insert into users (email, name) values ($1, $2) on conflict (email) do update set name = coalesce(users.name, excluded.name) returning id",
            [contactEmail, contactName],
          )).rows[0];
          await c.query("insert into memberships (user_id, brand_id, role, added_by) values ($1, $2, 'owner', $3)", [user.id, brandId, v.userId]);
          await record(c, personActor(v), { action: "person_added", brandId, summary: `Added ${contactEmail} as an owner`, details: { userId: user.id, role: "owner", was: null } });
        }
        return r.rows[0];
      });
      if (!created) return reply.code(409).send({ message: `${name} is already on file.` });
      if (contactEmail) {
        await deps.mailer.send(inviteEmail(contactEmail, v.name ?? v.email, name, "owner", `${deps.baseUrl}/sign-in`));
        return { ...created, message: `${name} is on file, and we've emailed ${contactEmail} to sign in as its owner.` };
      }
      return { ...created, message: `${name} is on file. Add its owner from the brand's People tab.` };
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId", access: "brand:read",
    handler: async (req) => {
      const id = req.params.brandId;
      const name = (await brandName(id))!;
      const today = new Date();
      const est = await buildEstimate(pool, { id, name }, nextReportDataYear(today), today.toISOString().slice(0, 10));
      const started = (await pool.query(
        `select (select count(*)::int from skus where brand_id = $1) as products,
                (select count(*)::int from sales_imports where brand_id = $1) as "salesFiles",
                (select count(*)::int from spec_requests where brand_id = $1) as requests`,
        [id],
      )).rows[0];
      return { id, name, estimate: est, started };
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/estimate.csv", access: "brand:read",
    handler: async (req, reply) => {
      const id = req.params.brandId;
      const name = (await brandName(id))!;
      const today = new Date();
      const est = await buildEstimate(pool, { id, name }, nextReportDataYear(today), today.toISOString().slice(0, 10));
      const file = `${name.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-packaging-fees-${est.dataYear}.csv`;
      return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${file}"`).send(estimateCsv(est));
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/sales", access: "brand:read",
    handler: async (req) => ({
      imports: (await pool.query(
        `select i.id, i.source, i.file_name, i.imported_at, i.lines_added, i.lines_already_counted, i.lines_set_aside,
                coalesce(u.name, u.email) as uploaded_by
           from sales_imports i left join users u on u.id = i.uploaded_by
          where i.brand_id = $1 order by i.imported_at desc limit 50`,
        [req.params.brandId],
      )).rows.map((r) => ({ ...r, source: SOURCE_NAMES[r.source as SalesSource] })),
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/sales", access: "brand:upload", bodyLimit: 30 * 1024 * 1024,
    handler: async (req, reply, v) => {
      const text = typeof req.body?.text === "string" ? req.body.text : "";
      const fileName = str(req.body?.fileName)?.slice(0, 200) ?? null;
      if (!text.trim()) return reply.code(400).send({ message: "That file is empty. Choose the export you downloaded and try again." });
      const source = detectSource(text);
      let parsed: ParsedSales;
      try {
        parsed = READERS[source](text);
      } catch (err) {
        return reply.code(400).send({ message: (err as Error).message });
      }
      const result = await withTransaction(async (c) => {
        const r = await importSales(c, req.params.brandId, source, fileName, parsed, v.userId);
        await record(c, personActor(v), salesEvent(req.params.brandId, SOURCE_NAMES[source], fileName, r));
        return r;
      });
      return { source: SOURCE_NAMES[source], rowsRead: parsed.rowsRead, ...result };
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/packaging", access: "brand:read",
    handler: async (req, _reply, _v, deps) => {
      const id = req.params.brandId;
      const skus = (await pool.query(
        `select k.code, k.name, c.stock_item, c.material, c.format, c.weight_grams, sc.units_per_sku, s.name as supplier
           from skus k left join sku_components sc on sc.sku_id = k.id
           left join components c on c.id = sc.component_id left join suppliers s on s.id = c.supplier_id
          where k.brand_id = $1 order by k.code, c.stock_item`,
        [id],
      )).rows;
      const bySku = new Map<string, { code: string; name: string; components: unknown[] }>();
      for (const r of skus) {
        const sku = bySku.get(r.code) ?? { code: r.code, name: r.name, components: [] as unknown[] };
        if (r.stock_item) {
          sku.components.push({
            item: r.stock_item, supplier: r.supplier, material: label(MATERIALS, r.material), kind: label(FORMATS, r.format),
            grams: Number(r.weight_grams), perSku: r.units_per_sku,
          });
        }
        bySku.set(r.code, sku);
      }
      const waiting = (await pool.query(
        `select r.id, s.name as supplier, s.contact_email as email, r.items, r.sent_at, r.emailed_at, r.overdue_at is not null as overdue,
                $2 || '/spec/' || r.token as link
           from spec_requests r join suppliers s on s.id = r.supplier_id
          where r.brand_id = $1 and r.answered_at is null order by r.sent_at`,
        [id, deps.baseUrl],
      )).rows;
      // SKUs in the sales files that aren't on the product list, most sold first.
      const unlisted = (await pool.query(
        `select l.sku_code as code, sum(l.quantity)::int as units, mode() within group (order by l.product_name) as name
           from sales_lines l where l.brand_id = $1 and not exists (select 1 from skus k where k.brand_id = $1 and k.code = l.sku_code)
          group by l.sku_code order by units desc, code limit 200`,
        [id],
      )).rows;
      const links = (await pool.query(
        `select sc.component_id, k.code, sc.units_per_sku from sku_components sc join skus k on k.id = sc.sku_id where k.brand_id = $1 order by k.code`,
        [id],
      )).rows;
      const own = (await brandName(id))!;
      // Every spec this brand may use: its own suppliers' answers, and ones a
      // supplier shared with any buyer from a request another brand sent.
      const specs = (await usableSpecs(pool, id)).map((sp) => ({
        id: sp.id, supplier: sp.supplier, item: sp.stockItem, supplierCode: sp.supplierCode,
        material: label(MATERIALS, sp.material), kind: label(FORMATS, sp.format), grams: sp.weightGrams,
        sharedFromAnotherBrand: sp.askedBy !== own, submittedAt: sp.submittedAt,
        on: links.filter((l) => l.component_id === sp.id).map((l) => ({ code: l.code, units: l.units_per_sku })),
      }));
      return { skus: [...bySku.values()], waiting, unlisted, specs };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/skus", access: "brand:upload",
    handler: (req, reply, v) => refusing(reply, async () => {
      const b = req.body ?? {};
      const list: [string, string][] = typeof b.text === "string"
        ? readSkuList(b.text)
        : Array.isArray(b.skus) ? b.skus.map((x: { code?: unknown; name?: unknown }) => [String(x?.code ?? ""), String(x?.name ?? "")] as [string, string]) : [];
      const r = await withTransaction((c) => saveSkus(c, personActor(v), req.params.brandId, list));
      const parts = [r.added && `${r.added} ${r.added === 1 ? "product" : "products"} added`, r.renamed && `${r.renamed} renamed`].filter(Boolean);
      return { ...r, message: `${parts.length ? parts.join(", ") : "Nothing new: those are all on the list already"}. ${r.total} on the list in all.` };
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/skus/remove", access: "brand:upload",
    handler: (req, reply, v) => refusing(reply, async () => ({
      message: await withTransaction((c) => removeSku(c, personActor(v), req.params.brandId, String(req.body?.code ?? ""))),
    })),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/spec-requests", access: "brand:upload",
    handler: (req, reply, v, deps) => refusing(reply, async () => {
      const brandId = req.params.brandId;
      const made = await withTransaction((c) => requestSpecs(c, personActor(v), brandId, {
        supplier: req.body?.supplier, email: req.body?.email, items: req.body?.items, note: req.body?.note,
      }, deps.baseUrl));
      if (!made.to) return { link: made.link, message: `Saved. We have no email for ${made.supplier}, so send them this link yourself.` };
      // The request is saved either way. If the email fails, say so rather than
      // fail the whole thing, which would invite a second, duplicate request.
      try {
        await emailRequest(deps, brandId, made.id, v);
      } catch (err) {
        req.log.error(err);
        return { link: made.link, message: `Saved, but our email to ${made.to} didn't go. Use "Email it" under Waiting on suppliers to try again, or copy the link and send it yourself.` };
      }
      return { link: made.link, message: `We've emailed ${made.supplier} at ${made.to}. Replies come to you.` };
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/spec-requests/:requestId/email", access: "brand:upload",
    handler: async (req, reply, v, deps) => {
      const { brandId, requestId } = req.params;
      if (!UUID.test(requestId)) return reply.code(404).send({ message: "That request isn't one of this brand's." });
      const to = str(req.body?.email);
      if (to && !normaliseEmail(to)) return reply.code(400).send({ message: `"${to}" doesn't look like an email address.` });
      const r = (await pool.query(
        "select r.supplier_id, r.answered_at from spec_requests r where r.id = $1 and r.brand_id = $2", [requestId, brandId],
      )).rows[0];
      if (!r) return reply.code(404).send({ message: "That request isn't one of this brand's." });
      if (r.answered_at) return reply.code(409).send({ message: "They've already answered this one." });
      if (to) await pool.query("update suppliers set contact_email = $2 where id = $1", [r.supplier_id, normaliseEmail(to)]);
      const sent = await emailRequest(deps, brandId, requestId, v);
      if (!sent) return reply.code(400).send({ message: "We have no email for this supplier. Enter one and send it again." });
      return { message: `Sent again to ${sent}.` };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/specs/:componentId/link", access: "brand:upload",
    handler: (req, reply, v) => refusing(reply, async () => {
      const { brandId, componentId } = req.params;
      if (!UUID.test(componentId)) throw new Refusal("That spec isn't one this brand can use.", 404);
      const codes = Array.isArray(req.body?.skus) ? (req.body.skus as unknown[]).map(String) : [];
      const lines = await withTransaction((c) => linkSpec(c, personActor(v), brandId, componentId, codes, Number(req.body?.units ?? 1)));
      return { message: lines.join(". ") + "." };
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/specs/:componentId/unlink", access: "brand:upload",
    handler: (req, reply, v) => refusing(reply, async () => {
      const { brandId, componentId } = req.params;
      if (!UUID.test(componentId)) throw new Refusal("That spec isn't one this brand can use.", 404);
      return { message: await withTransaction((c) => unlinkSpec(c, personActor(v), brandId, componentId, String(req.body?.sku ?? ""))) };
    }),
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/review", access: "brand:staff",
    handler: async (req) => {
      const id = req.params.brandId;
      const comps = (await pool.query(
        `select distinct c.id, c.stock_item, c.supplier_code, c.material, c.format, c.weight_grams, c.notes, s.name as supplier,
                f.small_format, f.clear, f.set_by as facts_by
           from sku_components sc join skus k on k.id = sc.sku_id join components c on c.id = sc.component_id
           join suppliers s on s.id = c.supplier_id left join component_facts f on f.component_id = c.id
          where k.brand_id = $1 order by s.name, c.stock_item`,
        [id],
      )).rows;
      const picked = (await pool.query(
        "select component_id, state, category_key, reason, decided_by from component_categories where component_id = any($1)",
        [comps.map((c) => c.id)],
      )).rows;
      const skusOf = (await pool.query(
        "select sc.component_id, array_agg(k.code order by k.code) as codes from sku_components sc join skus k on k.id = sc.sku_id where k.brand_id = $1 group by sc.component_id",
        [id],
      )).rows;
      const components = comps.map((c) => {
        const facts = { small: c.small_format as boolean | null, clear: c.clear as boolean | null };
        const states = STATES.map((st) => {
          const p = picked.find((x) => x.component_id === c.id && x.state === st);
          if (p) return { state: st, key: p.category_key, name: categoryKeys(st).get(p.category_key) ?? p.category_key, why: p.reason, pickedBy: p.decided_by };
          const place = placeComponent(st, c.material, c.format, facts);
          return "key" in place
            ? { state: st, key: place.key, name: categoryKeys(st).get(place.key) ?? place.key, why: place.why, pickedBy: null }
            : { state: st, ask: place.ask, why: place.why };
        });
        return {
          id: c.id, item: c.stock_item, supplierCode: c.supplier_code, supplier: c.supplier, notes: c.notes,
          material: label(MATERIALS, c.material), kind: label(FORMATS, c.format), grams: Number(c.weight_grams),
          facts, factsBy: c.facts_by, states, skus: skusOf.find((x) => x.component_id === c.id)?.codes ?? [],
        };
      });
      // Components still waiting on an answer come first.
      components.sort((a, b) => Number(b.states.some((x) => "ask" in x)) - Number(a.states.some((x) => "ask" in x)));
      const dataYear = nextReportDataYear(new Date());
      const counted = await countedSales(pool, id);
      const duplicates = counted.possible
        .filter((p) => p.orderedOn.startsWith(`${dataYear}-`))
        .map((p) => ({ a: p.a, b: p.b, names: [orderName(p.a), orderName(p.b)], sku: p.sku, state: p.state, units: p.units, daysApart: p.daysApart }));
      const decided = (await pool.query(
        "select source_a, ref_a, source_b, ref_b, same, reason, decided_by, decided_at from order_matches where brand_id = $1 order by decided_at desc",
        [id],
      )).rows.map((m) => ({
        names: [orderName({ source: m.source_a, ref: m.ref_a }), orderName({ source: m.source_b, ref: m.ref_b })],
        same: m.same, reason: m.reason, by: m.decided_by, at: m.decided_at,
      }));
      const categories = Object.fromEntries(STATES.map((st) => [st, [...categoryKeys(st)].map(([key, name]) => ({ key, name }))]));
      return { dataYear, components, categories, duplicates, decided };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/components/:componentId/facts", access: "brand:staff",
    handler: (req, reply, v) => refusing(reply, async () => {
      const { brandId, componentId } = req.params;
      await onBrand(brandId, componentId);
      const yn = (x: unknown) => (x === true || x === false ? x : null);
      const message = await withTransaction((c) => setFacts(c, personActor(v), v.name ?? v.email, componentId,
        { small: yn(req.body?.small), clear: yn(req.body?.clear), note: str(req.body?.note) }, brandId));
      return { message };
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/components/:componentId/category", access: "brand:staff",
    handler: (req, reply, v) => refusing(reply, async () => {
      const { brandId, componentId } = req.params;
      await onBrand(brandId, componentId);
      const state = stateOf(req.body?.state);
      const message = await withTransaction((c) => req.body?.clear === true
        ? clearCategory(c, personActor(v), componentId, state, brandId)
        : pickCategory(c, personActor(v), v.name ?? v.email, componentId, state, String(req.body?.key ?? ""), String(req.body?.reason ?? ""), brandId));
      return { message };
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/matches", access: "brand:staff",
    handler: (req, reply, v) => refusing(reply, async () => {
      const order = (x: unknown) => {
        const o = x as { source?: unknown; ref?: unknown } | null;
        if (!o || typeof o.ref !== "string" || typeof o.source !== "string") throw new Refusal("Name both orders.");
        return { source: o.source as SalesSource, ref: o.ref };
      };
      if (typeof req.body?.same !== "boolean") throw new Refusal("Say whether they're the same order.");
      const message = await withTransaction((c) => decideMatch(c, personActor(v), v.name ?? v.email, req.params.brandId,
        order(req.body?.a), order(req.body?.b), req.body!.same as boolean, String(req.body?.reason ?? "")));
      return { message };
    }),
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/activity", access: "brand:read",
    handler: async (req, _reply, v) => ({
      // Staff see every open alert; the brand's own people see the ones meant for them.
      alerts: (await pool.query(
        `select kind, audience, message, opened_at from alerts
          where brand_id = $1 and resolved_at is null and ($2 or audience = 'brand') order by opened_at desc`,
        [req.params.brandId, v.isStaff],
      )).rows,
      events: (await pool.query(
        "select at, actor, action, summary from audit_events where brand_id = $1 order by at desc, id desc limit 200",
        [req.params.brandId],
      )).rows,
    }),
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/reports", access: "brand:read",
    handler: async (req) => {
      const id = req.params.brandId;
      const today = new Date();
      const est = await buildEstimate(pool, { id, name: (await brandName(id))! }, nextReportDataYear(today), today.toISOString().slice(0, 10));
      return { layout: REPORT_LAYOUT, reports: STATES.map((st) => supplyReport(est, st)) };
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/reports/:state/csv", access: "brand:read",
    handler: async (req, reply, v) => {
      const id = req.params.brandId;
      const state = req.params.state?.toUpperCase() as State;
      if (!STATES.includes(state)) return reply.code(404).send({ message: "We prepare reports for California, Colorado and Oregon only." });
      const name = (await brandName(id))!;
      const today = new Date();
      const report = supplyReport(await buildEstimate(pool, { id, name }, nextReportDataYear(today), today.toISOString().slice(0, 10)), state);
      await record(pool, personActor(v), {
        action: "report_downloaded", brandId: id,
        summary: `Downloaded the ${STATE_NAMES[state]} supply report for ${report.dataYear}: ${report.totals.pounds.toLocaleString("en-US", { maximumFractionDigits: 1 })} lb, ${report.blockers.length === 1 ? "1 thing" : `${report.blockers.length} things`} still to settle`,
        details: { state, totals: report.totals, blockers: report.blockers.length, layout: REPORT_LAYOUT },
      });
      const file = `${name.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-${state.toLowerCase()}-supply-${report.dataYear}.csv`;
      return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${file}"`).send(supplyCsv(report));
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/billing", access: "brand:read",
    handler: async (req, _reply, v) => ({
      ...(await billingFor(req.params.brandId)),
      // The pay button is for the brand's owners; staff record money instead.
      canPay: v.roles.get(req.params.brandId) === "owner",
      canRecord: v.isStaff,
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/billing/request", access: "brand:owner",
    handler: async (req, reply, v, deps) => {
      const brandId = req.params.brandId;
      const brand = (await brandName(brandId))!;
      const { standing: s } = await billingFor(brandId);
      if (!s) return reply.code(409).send({ message: "We haven't set a price for this brand yet. We'll be in touch with one." });
      if (s.openRequest) return reply.code(409).send({ message: "You've already asked for a payment link. We'll email it to you." });
      if (!s.next) return reply.code(409).send({ message: "There's nothing to pay right now." });
      const next = s.next;
      const paymentId = await withTransaction(async (c) => {
        const id = (await c.query(
          "insert into payments (brand_id, kind, amount_cents, status, requested_by) values ($1, $2, $3, 'requested', $4) returning id",
          [brandId, next.kind, next.amountCents, v.userId],
        )).rows[0].id as string;
        await record(c, personActor(v), { action: "payment_requested", brandId, summary: `Asked to pay the ${dollars(next.amountCents)} ${next.kind}` });
        return id;
      });
      const url = `${deps.baseUrl}/app/brands/${brandId}/billing`;
      const how = await deps.payments.start({
        paymentId, brandId, brand, kind: next.kind, amountCents: next.amountCents, payer: { name: v.name, email: v.email }, billingUrl: url,
      });
      if (how.how === "checkout") return { checkout: how.url, message: `Taking you to pay the ${dollars(next.amountCents)}.` };
      const staff = (await pool.query("select email from users where is_staff")).rows.map((r) => r.email as string);
      for (const s of staff) await deps.mailer.send(paymentRequestedToStaff(s, v.name ?? v.email, v.email, brand, next.kind, next.amountCents, url));
      await deps.mailer.send(paymentRequestedToOwner(v.email, brand, next.kind, next.amountCents));
      return { message: `Thanks. We'll email you a link to pay the ${dollars(next.amountCents)}.` };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/billing/quote", access: "brand:staff",
    handler: async (req, reply, v) => {
      const price = toCents(req.body?.price);
      const deposit = req.body?.deposit === "" || req.body?.deposit === undefined ? 0 : toCents(req.body?.deposit);
      if (!price) return reply.code(400).send({ message: "Enter the price in dollars, like 1500." });
      if (deposit === null || deposit > price) return reply.code(400).send({ message: "Enter a deposit no bigger than the price, or leave it empty for none." });
      const brandId = req.params.brandId;
      await withTransaction(async (c) => {
        await c.query(
          `insert into quotes (brand_id, price_cents, deposit_cents, note, set_by) values ($1, $2, $3, $4, $5)
           on conflict (brand_id) do update set price_cents = $2, deposit_cents = $3, note = $4, set_by = $5, set_at = now()`,
          [brandId, price, deposit, str(req.body?.note), personActor(v).label],
        );
        await record(c, personActor(v), { action: "price_set", brandId, summary: `Price set to ${dollars(price)}, with a ${dollars(deposit)} deposit` });
      });
      return { message: `Price set to ${dollars(price)}, with a ${dollars(deposit)} deposit.` };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/billing/payments", access: "brand:staff",
    handler: async (req, reply, v, deps) => {
      const brandId = req.params.brandId;
      const kind = ["deposit", "balance", "refund"].includes(String(req.body?.kind)) ? (req.body!.kind as "deposit" | "balance" | "refund") : null;
      const amount = toCents(req.body?.amount);
      const method = str(req.body?.method);
      if (!kind) return reply.code(400).send({ message: "Choose whether this is the deposit, the rest of the fee, or a refund." });
      if (!amount) return reply.code(400).send({ message: "Enter the amount in dollars." });
      if (!method) return reply.code(400).send({ message: "Say how it was paid, like \"card, by payment link\" or \"bank transfer\"." });
      const brand = (await brandName(brandId))!;
      await withTransaction((c) => recordPayment(c, personActor(v), brandId, { kind, amountCents: amount, method, reference: str(req.body?.reference) }));
      const after = (await billingFor(brandId)).standing;
      for (const o of await ownerEmails(brandId)) await deps.mailer.send(paymentReceived(o, brand, kind, amount, after?.dueCents ?? 0));
      return { message: `${kind === "refund" ? "Refund" : "Payment"} of ${dollars(amount)} recorded. The owners have been emailed.` };
    },
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/billing/payments/:paymentId/cancel", access: "brand:staff",
    handler: async (req, reply, v) => {
      const { brandId, paymentId } = req.params;
      if (!UUID.test(paymentId)) return reply.code(404).send({ message: "That payment request isn't open." });
      const done = await withTransaction(async (c) => {
        const r = await c.query("update payments set status = 'cancelled' where id = $1 and brand_id = $2 and status = 'requested' returning amount_cents, kind", [paymentId, brandId]);
        if (r.rowCount) await record(c, personActor(v), { action: "payment_request_cancelled", brandId, summary: `Cancelled the request to pay ${dollars(r.rows[0].amount_cents)} (${r.rows[0].kind})` });
        return r.rowCount;
      });
      return done ? { message: "Request cancelled." } : reply.code(404).send({ message: "That payment request isn't open." });
    },
  },
  {
    method: "GET", url: "/api/app/brands/:brandId/people", access: "brand:read",
    handler: async (req, _reply, v) => ({
      canManage: decide(v, "brand:people", req.params.brandId) === "allow",
      people: (await pool.query(
        `select u.id, u.email, u.name, m.role, u.last_sign_in_at, coalesce(a.name, a.email) as added_by
           from memberships m join users u on u.id = m.user_id left join users a on a.id = m.added_by
          where m.brand_id = $1 order by m.role, u.email`,
        [req.params.brandId],
      )).rows,
    }),
  },
  {
    method: "POST", url: "/api/app/brands/:brandId/people", access: "brand:people",
    handler: async (req, reply, v, deps) => {
      const brandId = req.params.brandId;
      const email = normaliseEmail(req.body?.email);
      const role = req.body?.role === "owner" ? "owner" : req.body?.role === "member" ? "member" : null;
      if (!email) return reply.code(400).send({ message: "Enter the email address they'll sign in with." });
      if (!role) return reply.code(400).send({ message: "Choose whether they're an owner or a member." });
      if (!mayGrant(v, brandId, role)) return reply.code(403).send({ message: "Only the brand's owners can add people." });
      const brand = (await brandName(brandId))!;
      const outcome = await withTransaction(async (c) => {
        const user = (await c.query(
          `insert into users (email, name) values ($1, $2) on conflict (email) do update set name = coalesce(users.name, excluded.name)
           returning id`,
          [email, str(req.body?.name)],
        )).rows[0];
        const prior = (await c.query("select role from memberships where user_id = $1 and brand_id = $2", [user.id, brandId])).rows[0];
        if (prior?.role === "owner" && role === "member" && (await ownerCount(c, brandId)) === 1) {
          return { refused: `${email} is ${brand}'s only owner. Make someone else an owner first.` };
        }
        await c.query(
          `insert into memberships (user_id, brand_id, role, added_by) values ($1, $2, $3, $4)
           on conflict (user_id, brand_id) do update set role = excluded.role`,
          [user.id, brandId, role, v.userId],
        );
        if (prior?.role !== role) {
          await record(c, personActor(v), {
            action: prior ? "role_changed" : "person_added", brandId,
            summary: prior ? `${email} is now ${role === "owner" ? "an owner" : "a member"} (was ${prior.role})` : `Added ${email} as ${role === "owner" ? "an owner" : "a member"}`,
            details: { userId: user.id, role, was: prior?.role ?? null },
          });
        }
        return { prior: prior?.role ?? null };
      });
      if ("refused" in outcome) return reply.code(409).send({ message: outcome.refused });
      if (outcome.prior === null) {
        await deps.mailer.send(inviteEmail(email, v.name ?? v.email, brand, role, `${deps.baseUrl}/sign-in`));
        return { message: `${email} can now sign in to ${brand}. We've emailed them how.` };
      }
      return { message: outcome.prior === role ? `${email} was already a ${role} of ${brand}.` : `${email} is now ${role === "owner" ? "an owner" : "a member"} of ${brand}.` };
    },
  },
  {
    method: "DELETE", url: "/api/app/brands/:brandId/people/:userId", access: "brand:people",
    handler: async (req, reply, v) => {
      const { brandId, userId } = req.params;
      if (!UUID.test(userId)) return reply.code(404).send({ message: "That person isn't part of this brand." });
      const result = await withTransaction(async (c) => {
        const m = (await c.query("select role from memberships where user_id = $1 and brand_id = $2 for update", [userId, brandId])).rows[0];
        if (!m) return "missing";
        if (m.role === "owner" && (await ownerCount(c, brandId)) === 1) return "last-owner";
        await c.query("delete from memberships where user_id = $1 and brand_id = $2", [userId, brandId]);
        const who = (await c.query("select email from users where id = $1", [userId])).rows[0]?.email ?? "someone";
        await record(c, personActor(v), { action: "person_removed", brandId, summary: `Removed ${who} (was ${m.role === "owner" ? "an owner" : "a member"})`, details: { userId } });
        return "removed";
      });
      if (result === "missing") return reply.code(404).send({ message: "That person isn't part of this brand." });
      if (result === "last-owner") return reply.code(409).send({ message: "They're the brand's only owner. Make someone else an owner first." });
      return { message: "Removed. They lost access straight away." };
    },
  },
];

/** Runs a change, turning a Refusal into its message and status. */
async function refusing(reply: FastifyReply, run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Refusal) return reply.code(err.status).send({ message: err.message });
    throw err;
  }
}

/** Emails a supplier the link to an open request, from the person who asked. Returns the address, or null if there's none. */
async function emailRequest(deps: AppDeps, brandId: string, requestId: string, v: Viewer): Promise<string | null> {
  const r = (await pool.query(
    `select r.token, r.items, r.note, s.contact_email, b.name as brand, u.name as asker_name, u.email as asker_email, u.is_staff as asker_staff
       from spec_requests r join suppliers s on s.id = r.supplier_id join brands b on b.id = r.brand_id
       left join users u on u.id = coalesce(r.requested_by, $3)
      where r.id = $1 and r.brand_id = $2`,
    [requestId, brandId, v.userId],
  )).rows[0];
  if (!r?.contact_email) return null;
  // The person at the brand who asked gets the replies. A request staff made
  // for the brand, or one from the command line resent by staff, comes from us.
  const asker = r.asker_email && !r.asker_staff ? { name: r.asker_name, email: r.asker_email } : null;
  await deps.mailer.send(specRequestEmail(r.contact_email, r.brand, asker, r.items, r.note, `${deps.baseUrl}/spec/${r.token}`));
  await pool.query("update spec_requests set emailed_at = now() where id = $1", [requestId]);
  await record(pool, personActor(v), { action: "spec_request_emailed", brandId, summary: `Emailed the spec request to ${r.contact_email}`, details: { requestId } });
  return r.contact_email;
}

/** A component staff may decide on from this brand's screens: one on its products. */
async function onBrand(brandId: string, componentId: string): Promise<void> {
  if (!UUID.test(componentId)) throw new Refusal("There's no such component on this brand's products.", 404);
  const r = await pool.query(
    "select 1 from sku_components sc join skus k on k.id = sc.sku_id where k.brand_id = $1 and sc.component_id = $2 limit 1",
    [brandId, componentId],
  );
  if (!r.rowCount) throw new Refusal("There's no such component on this brand's products.", 404);
}

async function ownerCount(c: { query: typeof pool.query }, brandId: string): Promise<number> {
  return (await c.query("select count(*)::int as n from memberships where brand_id = $1 and role = 'owner'", [brandId])).rows[0].n;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function registerApp(app: FastifyInstance, deps: AppDeps) {
  for (const route of APP_ROUTES) {
    app.route({
      method: route.method,
      url: route.url,
      ...(route.bodyLimit ? { bodyLimit: route.bodyLimit } : {}),
      handler: async (req, reply) => {
        const viewer = await viewerFor(pool, sessionToken(req));
        if (!viewer) return reply.code(401).send({ message: "You're signed out. Sign in again to carry on." });
        const params = (req.params ?? {}) as Record<string, string>;
        const brandId = params.brandId;
        if (brandId !== undefined && (!UUID.test(brandId) || (await brandName(brandId)) === null)) {
          return reply.code(404).send({ message: NO_BRAND });
        }
        const verdict = decide(viewer, route.access, brandId);
        if (verdict === "not-found") return reply.code(404).send({ message: NO_BRAND });
        if (verdict === "forbidden") {
          return reply.code(403).send({ message: FORBIDDEN[route.access] ?? "You don't have access to this." });
        }
        return route.handler(req as Req, reply, viewer, deps);
      },
    });
  }
}

export type { Role };
