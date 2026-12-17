import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/check.ts";
import type { StateRule } from "../src/types.ts";

// Made-up rules, so these tests pin the logic and not any state's real figures.
const src = { title: "Test source", url: "https://example.org", checkedOn: "2026-12-17" };
const rule = (code: "CA" | "CO" | "OR", usd: number, basis: "state_sales" | "gross_revenue"): StateRule => ({
  code,
  name: { CA: "California", CO: "Colorado", OR: "Oregon" }[code],
  law: { name: "Test Act", citation: "T 1", source: src },
  pro: { name: "Test PRO", url: "https://example.org" },
  threshold: { usd, basis, plain: "The test threshold.", source: src },
  exemptions: [{ id: "tiny", question: "Under one ton?", ifYes: "Tiny producers are exempt.", source: src }],
  dates: [],
  disputes: [],
});
const CA = rule("CA", 1_000_000, "state_sales");
const OR = rule("OR", 5_000_000, "gross_revenue");

test("no sales into a state means its law doesn't reach you", () => {
  const [r] = check({ salesByState: {} }, [CA]);
  assert.equal(r.outcome, "no_sales");
});

test("state-sales threshold compares sales into that state", () => {
  assert.equal(check({ salesByState: { CA: 999_999 } }, [CA])[0].outcome, "exempt");
  assert.equal(check({ salesByState: { CA: 1_000_000 } }, [CA])[0].outcome, "applies");
});

test("revenue threshold uses total revenue, not the state's sales", () => {
  const small = check({ salesByState: { OR: 100_000 }, grossRevenueUsd: 4_000_000 }, [OR])[0];
  const big = check({ salesByState: { OR: 100_000 }, grossRevenueUsd: 6_000_000 }, [OR])[0];
  assert.equal(small.outcome, "exempt");
  assert.equal(big.outcome, "applies");
});

test("revenue threshold without revenue asks for it", () => {
  assert.equal(check({ salesByState: { OR: 100_000 } }, [OR])[0].outcome, "need_more");
});

test("a yes to an exemption question exempts a brand over the threshold", () => {
  const r = check({ salesByState: { CA: 2_000_000 }, answers: { "CA.tiny": "yes" } }, [CA])[0];
  assert.equal(r.outcome, "exempt");
  assert.match(r.reasons.join(" "), /Tiny producers/);
});

test("unanswered exemption questions stay open on an 'applies' result, answered no ones don't", () => {
  const open = check({ salesByState: { CA: 2_000_000 } }, [CA])[0];
  assert.equal(open.outcome, "applies");
  assert.equal(open.openQuestions.length, 1);
  const closed = check({ salesByState: { CA: 2_000_000 }, answers: { "CA.tiny": "no" } }, [CA])[0];
  assert.equal(closed.openQuestions.length, 0);
});

test("an answer for one state doesn't leak into another", () => {
  const r = check({ salesByState: { OR: 1 }, grossRevenueUsd: 9_000_000, answers: { "CA.tiny": "yes" } }, [OR])[0];
  assert.equal(r.outcome, "applies");
});
