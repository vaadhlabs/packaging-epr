// Shapes for the state rules and the checker's answer. Every rule carries the
// source it came from and the day someone last read that source, because a
// brand acting on this needs to know both.

export type StateCode = "CA" | "CO" | "OR";

export interface Source {
  /** What the reader sees, e.g. "CalRecycle, SB 54 producer page". */
  title: string;
  url: string;
  /** ISO date the source was last read by a person, e.g. "2026-12-17". */
  checkedOn: string;
  /** A short quote that backs the claim, when one helps. */
  quote?: string;
}

export interface Threshold {
  usd: number;
  /** Whose money counts: sales into this state, or the producer's revenue everywhere. */
  basis: "state_sales" | "gross_revenue";
  /** The rule in plain words, for the page. */
  plain: string;
  source: Source;
}

/** A yes/no question that can exempt a brand which is over the money threshold. */
export interface Exemption {
  id: string;
  question: string;
  /** Shown when the brand answers yes. */
  ifYes: string;
  source: Source;
}

export interface KeyDate {
  /** ISO date ("2027-05-31"), or a month ("2027-01") when the source gives no day, or null when it isn't set yet. */
  date: string | null;
  what: string;
  source: Source;
  note?: string;
}

/** Where credible sources disagree. Shown on the page as is; we don't pick. */
export interface Dispute {
  topic: string;
  positions: { says: string; source: Source }[];
  /** What it means for the brand while it's unsettled. */
  meanwhile: string;
}

export interface StateRule {
  code: StateCode;
  name: string;
  law: { name: string; citation: string; source: Source };
  /** The producer responsibility organisation brands join and report to. */
  pro: { name: string; url: string };
  threshold: Threshold;
  /** How a brand under the threshold claims its exemption, if it has to. */
  claimingExemption?: { plain: string; source: Source };
  exemptions: Exemption[];
  dates: KeyDate[];
  disputes: Dispute[];
  /** The penalty in plain words, if the source states one. */
  penalty?: { plain: string; source: Source };
}

export type Answer = "yes" | "no" | "unsure";

export interface CheckInput {
  /** Last full year's sales into each state, in US dollars. Leave a state out, or 0, if you don't sell there. */
  salesByState: Partial<Record<StateCode, number>>;
  /** Last full year's gross revenue from everything, everywhere, in US dollars. */
  grossRevenueUsd?: number;
  /** Answers to exemption questions, keyed by `${state}.${exemption id}`. */
  answers?: Record<string, Answer>;
}

export type Outcome =
  /** Over the threshold and no exemption claimed. */
  | "applies"
  /** Under the threshold, or answered yes to an exemption. */
  | "exempt"
  /** No sales into the state. */
  | "no_sales"
  /** We need a figure we don't have yet. */
  | "need_more";

export interface StateResult {
  state: StateCode;
  name: string;
  outcome: Outcome;
  /** One sentence the page leads with. */
  headline: string;
  /** Why, in order. */
  reasons: string[];
  /** Exemption questions still open that could change the answer. */
  openQuestions: Exemption[];
  rule: StateRule;
}
