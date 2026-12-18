// Where a brand stands with us, worked out from its quote and payments.
// No database and no provider here, so the arithmetic can be tested alone.

export interface Quote { priceCents: number; depositCents: number }
export interface Payment { kind: "deposit" | "balance" | "refund"; amountCents: number; status: "requested" | "paid" | "cancelled" }

export interface Standing {
  priceCents: number;
  paidCents: number;
  refundedCents: number;
  /** What's left to pay. Never below zero. */
  dueCents: number;
  depositPaid: boolean;
  /** What the owner's "pay" button asks for next, or null when nothing is owed or a request is already open. */
  next: { kind: "deposit" | "balance"; amountCents: number } | null;
  openRequest: boolean;
}

export function standing(quote: Quote | null, payments: Payment[]): Standing | null {
  if (!quote) return null;
  const paid = payments.filter((p) => p.status === "paid");
  const paidCents = paid.filter((p) => p.kind !== "refund").reduce((t, p) => t + p.amountCents, 0);
  const refundedCents = paid.filter((p) => p.kind === "refund").reduce((t, p) => t + p.amountCents, 0);
  const net = paidCents - refundedCents;
  const dueCents = Math.max(0, quote.priceCents - net);
  const depositPaid = quote.depositCents === 0 || paid.some((p) => p.kind === "deposit");
  const openRequest = payments.some((p) => p.status === "requested");
  let next: Standing["next"] = null;
  if (!openRequest && dueCents > 0) {
    next = depositPaid ? { kind: "balance", amountCents: dueCents } : { kind: "deposit", amountCents: Math.min(quote.depositCents, dueCents) };
  }
  return { priceCents: quote.priceCents, paidCents, refundedCents, dueCents, depositPaid, next, openRequest };
}

export const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "1,500" or "1500.50" typed by a person, to cents. */
export function toCents(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const v = String(raw).replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const cents = Math.round(Number(v) * 100);
  return cents > 0 ? cents : null;
}
