// Brings the alerts table in line with alertsFor() for every brand, then
// emails what's new: one email per person per run, never one per alert.
// Brand owners get their brand's "brand" alerts; staff get everything new.
// Members see alerts on the screens but aren't emailed; choosing who gets
// what is a later setting.
import type pg from "pg";
import { withTransaction } from "../db.ts";
import { buildEstimate, nextReportDataYear } from "../fees/estimate.ts";
import { alertsFor } from "./rules.ts";
import type { Mailer } from "../mail/mailer.ts";
import { alertDigest } from "../mail/messages.ts";

export interface RunResult {
  opened: number;
  resolved: number;
  emailed: number;
}

export async function runAlerts(db: pg.Pool, mailer: Mailer, baseUrl: string, now = new Date()): Promise<RunResult> {
  const result: RunResult = { opened: 0, resolved: 0, emailed: 0 };
  const dataYear = nextReportDataYear(now);
  const asOf = now.toISOString().slice(0, 10);
  const brands = (await db.query("select id, name from brands order by name")).rows;

  for (const b of brands) {
    const estimate = await buildEstimate(db, b, dataYear, asOf);
    const overdue = (await db.query(
      `select r.id, s.name as supplier, r.items, floor(extract(epoch from $2::timestamptz - r.sent_at) / 86400)::int as days
         from spec_requests r join suppliers s on s.id = r.supplier_id
        where r.brand_id = $1 and r.answered_at is null and r.overdue_at is not null`,
      [b.id, now],
    )).rows;
    const hasSales = (await db.query(
      "select 1 from sales_lines where brand_id = $1 and ordered_on >= make_date($2, 1, 1) and ordered_on < make_date($2 + 1, 1, 1) limit 1",
      [b.id, dataYear],
    )).rowCount! > 0;
    const hasPrice = (await db.query("select 1 from quotes where brand_id = $1", [b.id])).rowCount! > 0;
    const wanted = alertsFor({ brand: b.name, today: now, estimate, overdueRequests: overdue, hasSalesInYear: hasSales, hasPrice });

    await withTransaction(async (c) => {
      const open = (await c.query("select id, kind, key from alerts where brand_id = $1 and resolved_at is null", [b.id])).rows;
      const want = new Map(wanted.map((w) => [`${w.kind}\u0000${w.key}`, w]));
      for (const o of open) {
        const w = want.get(`${o.kind}\u0000${o.key}`);
        if (w) {
          await c.query("update alerts set message = $2 where id = $1", [o.id, w.message]);
          want.delete(`${o.kind}\u0000${o.key}`);
        } else {
          await c.query("update alerts set resolved_at = $2 where id = $1", [o.id, now]);
          result.resolved++;
        }
      }
      for (const w of want.values()) {
        await c.query(
          "insert into alerts (brand_id, kind, key, audience, message, opened_at) values ($1, $2, $3, $4, $5, $6)",
          [b.id, w.kind, w.key, w.audience, w.message, now],
        );
        result.opened++;
      }
    });
  }

  // Email what hasn't been emailed yet, then mark it, so a run that fails
  // halfway sends the rest next time rather than twice.
  const fresh = (await db.query(
    `select a.id, a.brand_id, b.name as brand, a.audience, a.message from alerts a join brands b on b.id = a.brand_id
      where a.resolved_at is null and a.emailed_at is null order by b.name, a.opened_at`,
  )).rows;
  if (fresh.length === 0) return result;

  const owners = (await db.query(
    "select m.brand_id, u.email from memberships m join users u on u.id = m.user_id where m.role = 'owner'",
  )).rows;
  const staff = (await db.query("select email from users where is_staff")).rows.map((r) => r.email as string);

  const inbox = new Map<string, typeof fresh>();
  const add = (email: string, a: (typeof fresh)[number]) => inbox.set(email, [...(inbox.get(email) ?? []), a]);
  for (const a of fresh) {
    if (a.audience === "brand") for (const o of owners.filter((o) => o.brand_id === a.brand_id)) add(o.email, a);
    for (const s of staff) add(s, a);
  }
  for (const [email, alerts] of inbox) {
    await mailer.send(alertDigest(email, alerts.map((a) => ({ brand: a.brand, message: a.message })), `${baseUrl}/app`));
    result.emailed++;
  }
  await db.query("update alerts set emailed_at = $2 where id = any($1)", [fresh.map((a) => a.id), now]);
  return result;
}
