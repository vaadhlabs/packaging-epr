import { test } from "node:test";
import assert from "node:assert/strict";
import { dollars, standing, toCents, type Payment } from "../src/billing/ledger.ts";

const quote = { priceCents: 150_000, depositCents: 50_000 };
const paid = (kind: Payment["kind"], amountCents: number): Payment => ({ kind, amountCents, status: "paid" });

test("no price set: nothing to show and nothing to pay", () => {
  assert.equal(standing(null, []), null);
});

test("the deposit comes first, then the rest of the fee", () => {
  assert.deepEqual(standing(quote, [])!.next, { kind: "deposit", amountCents: 50_000 });
  const after = standing(quote, [paid("deposit", 50_000)])!;
  assert.equal(after.depositPaid, true);
  assert.equal(after.dueCents, 100_000);
  assert.deepEqual(after.next, { kind: "balance", amountCents: 100_000 });
  const done = standing(quote, [paid("deposit", 50_000), paid("balance", 100_000)])!;
  assert.equal(done.dueCents, 0);
  assert.equal(done.next, null);
});

test("an open request stops a second one; a cancelled one doesn't count", () => {
  const open = standing(quote, [{ kind: "deposit", amountCents: 50_000, status: "requested" }])!;
  assert.equal(open.openRequest, true);
  assert.equal(open.next, null);
  assert.equal(open.paidCents, 0);
  const cancelled = standing(quote, [{ kind: "deposit", amountCents: 50_000, status: "cancelled" }])!;
  assert.deepEqual(cancelled.next, { kind: "deposit", amountCents: 50_000 });
});

test("a refunded deposit is owed again, and overpaying never shows a negative balance", () => {
  const refunded = standing(quote, [paid("deposit", 50_000), paid("refund", 50_000)])!;
  assert.equal(refunded.refundedCents, 50_000);
  assert.equal(refunded.dueCents, 150_000);
  assert.equal(standing(quote, [paid("balance", 200_000)])!.dueCents, 0);
});

test("no deposit asked: the whole fee is the first payment", () => {
  assert.deepEqual(standing({ priceCents: 300_000, depositCents: 0 }, [])!.next, { kind: "balance", amountCents: 300_000 });
});

test("amounts as people type them", () => {
  assert.equal(toCents("1,500"), 150_000);
  assert.equal(toCents("$1500.5"), 150_050);
  assert.equal(toCents(500), 50_000);
  assert.equal(toCents("0"), null);
  assert.equal(toCents("12.345"), null);
  assert.equal(toCents("five hundred"), null);
  assert.equal(dollars(150_000), "$1,500");
  assert.equal(dollars(150_050), "$1,500.50");
});

test("payments go through a provider; manual is the only one, and a misspelt one stops the server", async () => {
  const { manualPayments, paymentsFromEnv } = await import("../src/billing/provider.ts");
  const was = process.env.PAYMENTS;
  try {
    delete process.env.PAYMENTS;
    assert.equal(paymentsFromEnv().name, "manual");
    process.env.PAYMENTS = "stripe";
    assert.throws(() => paymentsFromEnv(), /no payment provider by that name/);
  } finally {
    if (was === undefined) delete process.env.PAYMENTS; else process.env.PAYMENTS = was;
  }
  const how = await manualPayments.start({ paymentId: "p", brandId: "b", brand: "B", kind: "deposit", amountCents: 50000, payer: { name: null, email: "a@b.co" }, billingUrl: "" });
  assert.deepEqual(how, { how: "manual" });
});
