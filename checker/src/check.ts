import type { CheckInput, StateResult, StateRule } from "./types.ts";

const usd = (n: number) =>
  n >= 1_000_000
    ? `$${(n / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })} million`
    : `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Works out, for each state, whether its packaging law reaches the brand.
 * Pure: no network, no clock, no storage. The same input always gives the
 * same answer, so the page can run it in the browser and tests can pin it.
 */
export function check(input: CheckInput, rules: readonly StateRule[]): StateResult[] {
  return rules.map((rule) => checkState(input, rule));
}

function checkState(input: CheckInput, rule: StateRule): StateResult {
  const base = { state: rule.code, name: rule.name, rule, openQuestions: [] as StateRule["exemptions"] };
  const sales = input.salesByState[rule.code] ?? 0;

  if (!(sales > 0)) {
    return {
      ...base,
      outcome: "no_sales",
      headline: `${rule.name}'s law doesn't reach you while you don't sell there.`,
      reasons: [
        `You entered no sales into ${rule.name}. That includes sales through retailers, distributors and marketplaces that ship there. If any of those reach ${rule.name}, enter them and check again.`,
      ],
    };
  }

  const { threshold } = rule;
  const measured = threshold.basis === "state_sales" ? sales : input.grossRevenueUsd;
  if (measured === undefined || !(measured >= 0)) {
    return {
      ...base,
      outcome: "need_more",
      headline: `We need your total revenue to answer for ${rule.name}.`,
      reasons: [threshold.plain],
    };
  }

  const measuredWords =
    threshold.basis === "state_sales" ? `${usd(measured)} in ${rule.name} sales` : `${usd(measured)} in total revenue`;

  if (measured < threshold.usd) {
    const reasons = [`${threshold.plain} You entered ${measuredWords}, which is under ${usd(threshold.usd)}.`];
    if (rule.claimingExemption) reasons.push(rule.claimingExemption.plain);
    return { ...base, outcome: "exempt", headline: `You're under ${rule.name}'s threshold.`, reasons };
  }

  const reasons = [`${threshold.plain} You entered ${measuredWords}, which is at or over ${usd(threshold.usd)}.`];
  const answers = input.answers ?? {};
  const yes = rule.exemptions.find((e) => answers[`${rule.code}.${e.id}`] === "yes");
  if (yes) {
    return {
      ...base,
      outcome: "exempt",
      headline: `You're over ${rule.name}'s threshold, but an exemption covers you.`,
      reasons: [...reasons, yes.ifYes],
    };
  }

  const open = rule.exemptions.filter((e) => (answers[`${rule.code}.${e.id}`] ?? "unsure") !== "no");
  return {
    ...base,
    outcome: "applies",
    headline: `${rule.name}'s packaging law applies to you.`,
    reasons,
    openQuestions: open,
  };
}
