// How an owner pays. No provider is chosen yet, so the only one is manual:
// pressing pay tells our staff to send a payment link by hand, and staff
// record the money when it arrives (recordPayment, below).
//
// A real provider plugs in here, as one more PaymentProvider:
//   start()        returns its checkout's address, and the pay button goes there
//   readWebhook()  turns the provider's signed notice that money arrived into
//                  a settled payment. Serve it from server.ts on a route that
//                  keeps the raw body (signatures are over the exact bytes),
//                  and pass what it returns to recordPayment with systemActor.
// recordPayment is the one place a payment becomes paid, whoever reports it.
import type pg from "pg";
import { record, type Actor } from "../audit.ts";
import { dollars } from "./ledger.ts";

export interface PaymentAsk {
  paymentId: string;
  brandId: string;
  brand: string;
  kind: "deposit" | "balance";
  amountCents: number;
  payer: { name: string | null; email: string };
  billingUrl: string;
}

/** What the pay button does next: nothing more on screen (we'll email a link), or go to a checkout page. */
export type PaymentStart = { how: "manual" } | { how: "checkout"; url: string };

export interface SettledPayment {
  paymentId: string;
  amountCents: number;
  method: string;
  reference: string | null;
}

export interface PaymentProvider {
  name: string;
  start(ask: PaymentAsk): Promise<PaymentStart>;
  /** Null when the notice isn't genuine or isn't about a payment; providers without webhooks leave this out. */
  readWebhook?(headers: Record<string, string | string[] | undefined>, rawBody: string): Promise<SettledPayment | null>;
}

export const manualPayments: PaymentProvider = {
  name: "manual",
  start: async () => ({ how: "manual" }),
};

export function paymentsFromEnv(): PaymentProvider {
  const name = process.env.PAYMENTS ?? "manual";
  if (name === "manual") return manualPayments;
  throw new Error(`PAYMENTS=${name}: there's no payment provider by that name. The only one is "manual"; app/src/billing/provider.ts says how to add another.`);
}

export interface PaymentRecord {
  kind: "deposit" | "balance" | "refund";
  amountCents: number;
  method: string;
  reference: string | null;
  /** The request this settles, when the caller knows it (a provider's webhook does). */
  paymentId?: string;
}

/**
 * Marks money received or refunded. Settles the named request, or else the
 * oldest open request of the same kind, or else records money that came in
 * unasked. Runs in the caller's transaction.
 */
export async function recordPayment(c: pg.PoolClient, actor: Actor, brandId: string, p: PaymentRecord): Promise<void> {
  const open = p.kind === "refund" ? null : (await c.query(
    p.paymentId
      ? "select id from payments where brand_id = $1 and kind = $2 and status = 'requested' and id = $3 for update"
      : "select id from payments where brand_id = $1 and kind = $2 and status = 'requested' order by requested_at limit 1 for update",
    p.paymentId ? [brandId, p.kind, p.paymentId] : [brandId, p.kind],
  )).rows[0];
  if (open) {
    await c.query(
      "update payments set status = 'paid', amount_cents = $2, method = $3, reference = $4, recorded_by = $5, paid_at = now() where id = $1",
      [open.id, p.amountCents, p.method, p.reference, actor.label],
    );
  } else {
    await c.query(
      `insert into payments (brand_id, kind, amount_cents, status, method, reference, recorded_by, paid_at)
       values ($1, $2, $3, 'paid', $4, $5, $6, now())`,
      [brandId, p.kind, p.amountCents, p.method, p.reference, actor.label],
    );
  }
  await record(c, actor, {
    action: p.kind === "refund" ? "refund_recorded" : "payment_recorded", brandId,
    summary: `${p.kind === "refund" ? "Refunded" : "Received"} ${dollars(p.amountCents)} (${p.kind === "balance" ? "rest of the fee" : p.kind}), ${p.method}`,
  });
}
