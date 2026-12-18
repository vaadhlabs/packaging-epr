// One small web server: the built pages, the two endpoints the supplier spec
// form needs, sign-in, and the signed-in API behind the brand and staff
// screens. The checker page makes no server calls at all, so it can also be
// hosted on its own as static files.
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pool, withTransaction } from "./db.ts";
import { problemsWith, type SpecRequestView, type SpecSubmission } from "./shared/spec-options.ts";
import { mailerFromEnv } from "./mail/mailer.ts";
import { specsArrivedEmail } from "./mail/messages.ts";
import { paymentsFromEnv } from "./billing/provider.ts";
import { registerAuth, sameOriginOnly } from "./routes/auth.ts";
import { registerApp } from "./routes/app.ts";
import { record, supplierActor } from "./audit.ts";

const port = Number(process.env.PORT ?? 3000);
const dist = fileURLToPath(new URL("../dist/", import.meta.url));

const baseUrl = (process.env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, "");

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 64 * 1024 });
const mailer = mailerFromEnv((m) => app.log.info(m));

if (existsSync(dist)) {
  await app.register(fastifyStatic, { root: dist });
  app.get("/spec/:token", (_req, reply) => reply.sendFile("spec.html"));
  const screens = (_req: unknown, reply: { sendFile: (f: string) => unknown }) => reply.sendFile("app.html");
  app.get("/start", screens);
  app.get("/sign-in", screens);
  app.get("/sign-in/link", screens);
  app.get("/app", screens);
  app.get("/app/*", screens);
} else {
  app.log.warn("No built pages in dist/. Run `npm run build -w app` or use docker compose.");
}

sameOriginOnly(app, baseUrl);
registerAuth(app, { baseUrl, mailer });
registerApp(app, { baseUrl, mailer, payments: paymentsFromEnv() });

app.get("/healthz", async () => {
  await pool.query("select 1");
  return { ok: true };
});

const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;

async function loadRequest(token: string): Promise<(SpecRequestView & { id: string; supplierId: string }) | null> {
  const r = await pool.query(
    `select r.id, r.supplier_id, b.name as brand, s.name as supplier, r.items, r.note, r.sent_at, r.answered_at
       from spec_requests r join brands b on b.id = r.brand_id join suppliers s on s.id = r.supplier_id
      where r.token = $1`,
    [token],
  );
  if (!r.rowCount) return null;
  const row = r.rows[0];
  const comps = await pool.query(
    `select stock_item, supplier_code, format, material, weight_grams, recycled_pct, notes, share_scope,
            submitted_at, submitted_by_name
       from components where request_id = $1 order by submitted_at, stock_item`,
    [row.id],
  );
  return {
    id: row.id,
    supplierId: row.supplier_id,
    brand: row.brand,
    supplier: row.supplier,
    items: row.items,
    note: row.note,
    sentAt: row.sent_at.toISOString(),
    answeredAt: row.answered_at?.toISOString() ?? null,
    components: comps.rows.map((c) => ({
      stockItem: c.stock_item,
      supplierCode: c.supplier_code ?? "",
      format: c.format,
      material: c.material,
      weightGrams: Number(c.weight_grams),
      recycledPct: Number(c.recycled_pct),
      notes: c.notes ?? "",
      shareScope: c.share_scope,
      submittedAt: c.submitted_at.toISOString(),
      submittedBy: c.submitted_by_name,
    })),
  };
}

const NOT_FOUND =
  "We don't recognise this link. It may have been copied with a piece missing. Open it again from the email it came in, or reply to that email and we'll send a new one.";

app.get<{ Params: { token: string } }>("/api/spec-requests/:token", async (req, reply) => {
  const found = TOKEN.test(req.params.token) ? await loadRequest(req.params.token) : null;
  if (!found) return reply.code(404).send({ message: NOT_FOUND });
  const { id: _id, supplierId: _s, ...view } = found;
  return view;
});

app.post<{ Params: { token: string }; Body: SpecSubmission }>("/api/spec-requests/:token/components", async (req, reply) => {
  const found = TOKEN.test(req.params.token) ? await loadRequest(req.params.token) : null;
  if (!found) return reply.code(404).send({ message: NOT_FOUND });
  const body = req.body;
  const problems = body && typeof body === "object" ? problemsWith(body) : ["We didn't receive the form. Try sending it again."];
  if (problems.length) return reply.code(400).send({ message: "A few details need fixing before we can save this.", problems });

  await withTransaction(async (c) => {
    for (const comp of body.components) {
      await c.query(
        `insert into components (supplier_id, request_id, stock_item, supplier_code, format, material,
           weight_grams, recycled_pct, notes, share_scope, submitted_by_name, submitted_by_email)
         values ($1, $2, $3, nullif($4, ''), $5, $6, $7, $8, nullif($9, ''), $10, $11, $12)`,
        [found.supplierId, found.id, comp.stockItem.trim(), comp.supplierCode?.trim() ?? "", comp.format, comp.material,
         comp.weightGrams, comp.recycledPct, comp.notes?.trim() ?? "", comp.shareScope, body.name.trim(), body.email.trim()],
      );
    }
    await c.query("update spec_requests set answered_at = coalesce(answered_at, now()), overdue_at = null where id = $1", [found.id]);
    const brandId = (await c.query("select brand_id from spec_requests where id = $1", [found.id])).rows[0].brand_id;
    await record(c, supplierActor(body.name.trim(), body.email.trim(), found.supplier), {
      action: "spec_submitted", brandId,
      summary: `${found.supplier} sent specs: ${body.components.map((x) => `${x.stockItem.trim()}, ${x.weightGrams} g`).join("; ")}`,
      details: { requestId: found.id, components: body.components.map((x) => ({ item: x.stockItem.trim(), material: x.material, grams: x.weightGrams, shareScope: x.shareScope })) },
    });
  });
  req.log.info({ request: found.id, count: body.components.length }, "spec saved");
  // Tell whoever asked, so they come back and say which products use what.
  // The supplier's answer is saved either way; a failed email only goes in the log.
  try {
    const who = (await pool.query(
      `select r.brand_id, coalesce(
                (select array[u.email] from users u where u.id = r.requested_by and not u.is_staff),
                (select array_agg(u.email) from memberships m join users u on u.id = m.user_id where m.brand_id = r.brand_id and m.role = 'owner'),
                '{}') as emails
         from spec_requests r where r.id = $1`,
      [found.id],
    )).rows[0];
    const items = body.components.map((x) => x.stockItem.trim());
    for (const to of who.emails as string[]) {
      await mailer.send(specsArrivedEmail(to, found.brand, found.supplier, items, `${baseUrl}/app/brands/${who.brand_id}/packaging`));
    }
  } catch (err) {
    req.log.error(err, "couldn't email that specs arrived");
  }
  const { id: _id, supplierId: _s, ...view } = (await loadRequest(req.params.token))!;
  return view;
});

app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith("/api/")) return reply.code(404).send({ message: NOT_FOUND });
  return reply.code(404).type("text/html").send(
    '<!doctype html><meta charset="utf-8"><title>Page not found</title><body style="font-family:system-ui;max-width:640px;margin:48px auto;padding:0 24px">' +
      '<h1>There\'s no page at this address</h1><p>If you followed a link from an email, open it again from the email itself. ' +
      'The checker is at <a href="/">the home page</a>.</p>',
  );
});

app.setErrorHandler((err: { statusCode?: number }, req, reply) => {
  req.log.error(err);
  const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
  reply.code(status).send({
    message: status < 500
      ? "We couldn't read what was sent. Reload the page and try again."
      : "Our server hit a problem saving this. Nothing you entered was lost: keep this page open and try again in a minute.",
  });
});

const shutdown = async () => { await app.close(); await pool.end(); process.exit(0); };
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ port, host: "0.0.0.0" });
