// The state rules, as data. Each claim carries the page it came from and the
// day a person last read that page. When you change a rule, re-read its
// source and move checkedOn; when sources disagree, add both to `disputes`
// instead of picking one.
//
// California and Colorado statute text is cited from public.law copies of the
// official code, because the official code sites refused automated reads on
// the day these were checked. Re-read them on leginfo.legislature.ca.gov and
// leg.colorado.gov before relying on the exact wording.
import type { Source, StateRule } from "./types.ts";

const CHECKED = "2026-12-17";
const s = (title: string, url: string, quote?: string): Source => ({ title, url, checkedOn: CHECKED, quote });

// Shared sources
const CAA_REPORTING_POLICY = s(
  "Circular Action Alliance, Reporting Policy v2.2 (December 2026), section 3.3",
  "https://circularactionalliance.org/wp-content/uploads/2026/12/Reporting_Policy_V2.2-Dec-2026.pdf",
  "Participants' Producer Annual Supply Reports are due by May 31, annually, based on supply in the prior calendar year",
);
const CAA_FEE_WEBINAR = s(
  "Circular Action Alliance, fee-setting webinar (October 2026), page 29",
  "https://circularactionalliance.org/wp-content/uploads/2026/11/CircularActionAllianceWebinarFeeSetting2026.pdf",
);

// California
const CA_42060 = s(
  "California Public Resources Code §42060 (public.law copy)",
  "https://california.public.law/codes/public_resources_code_section_42060",
  "the department shall exempt producers, retailers, or wholesalers that, in the most recent calendar year, had gross sales of less than one million dollars ($1,000,000) in the state.",
);
const CA_42041 = s(
  "California Public Resources Code §42041 (public.law copy)",
  "https://california.public.law/codes/public_resources_code_section_42041",
);
const CA_42051 = s(
  "California Public Resources Code §42051 (public.law copy)",
  "https://california.public.law/codes/public_resources_code_section_42051",
);
const CA_42081 = s(
  "California Public Resources Code §42081 (public.law copy)",
  "https://california.public.law/codes/public_resources_code_section_42081",
  "impose an administrative civil penalty not to exceed fifty thousand dollars ($50,000) per day per violation",
);
const CA_REGS = s(
  "CalRecycle, SB 54 regulations as approved 1 May 2026 (14 CCR 18980 onward)",
  "https://www2.calrecycle.ca.gov/Docs/Web/138757",
);
const CA_EXEMPTIONS_PAGE = s(
  "CalRecycle, packaging EPR exemptions and exclusions",
  "https://calrecycle.ca.gov/packaging/packaging-epr/exemptionsexclusions/",
);
const CA_EPR_PAGE = s("CalRecycle, packaging EPR program page", "https://calrecycle.ca.gov/packaging/packaging-epr/");
const CAA_CA_PAGE = s("Circular Action Alliance, California page", "https://circularactionalliance.org/california/");
const CAA_CA_FEES = s(
  "Circular Action Alliance, California 2027 fee schedule",
  "https://circularactionalliance.org/wp-content/uploads/2026/11/CA-2027FeeSchedule_1126-1.pdf",
  "two invoices for their annual fees: 50% in January and 50% in July.",
);
const CA_DOCKET = s(
  "Nebraska v. Heller, E.D. Cal. 2:26-cv-02214, docket (CourtListener copy)",
  "https://www.courtlistener.com/docket/73515365/state-of-nebraska-v-heller/",
);
const HK_2026 = s(
  "Holland & Knight, \"California's Final EPR Regulations Now in Effect\" (11 May 2026)",
  "https://www.hklaw.com/en/insights/publications/2026/05/californias-final-epr-regulations-now-in-effect",
  "Early fees will instead be invoiced in mid-2026",
);
const TONKON_2026 = s(
  "Tonkon Torp, \"Key EPR Developments and 2027 Compliance Deadlines\" (20 November 2026)",
  "https://tonkon.com/alerts/key-epr-developments-and-2027-compliance-deadlines/",
);

// Colorado
const CO_FAQ = s(
  "Colorado CDPHE, Producer Responsibility Program FAQ (updated December 2026)",
  "https://docs.google.com/document/d/e/2PACX-1vRBCQEI85VjTKgro7xCgNB1OjuWP65JjoRS0TMIzgIo2opLqkJLS3VFbZ1s-giWxOinpObK89zKzaXC/pub",
  "less than $5,779,297 dollars effective July 1, 2026 … in realized gross total global revenue",
);
const CO_PAGE = s("Colorado CDPHE, Extended Producer Responsibility program page", "https://cdphe.colorado.gov/hm/epr-program");
const CO_713 = s(
  "Colorado Revised Statutes §25-17-713 (public.law copy, 2024 code)",
  "https://colorado.public.law/statutes/crs_25-17-713",
);
const CO_703 = s(
  "Colorado Revised Statutes §25-17-703 (public.law copy, 2024 code)",
  "https://colorado.public.law/statutes/crs_25-17-703",
);
const CO_708 = s(
  "Colorado Revised Statutes §25-17-708 (public.law copy, 2024 code)",
  "https://colorado.public.law/statutes/crs_25-17-708",
);

// Oregon
const OR_ORS = s(
  "Oregon Revised Statutes chapter 459A (2025 edition)",
  "https://www.oregonlegislature.gov/bills_laws/ors/ors459A.html",
);
const OR_FAQ = s(
  "Oregon DEQ, exemptions FAQ (updated 26 October 2026)",
  "https://www.oregon.gov/deq/recycling/Documents/RMAExemptionsFAQ.pdf",
  "The $5 million gross revenue limit is not specific to Oregon; it rather refers to a company's gross global revenues (i.e., sales).",
);
const OR_EXEMPTIONS_PAGE = s("Oregon DEQ, exemptions page", "https://www.oregon.gov/deq/recycling/pages/rma-exemptions.aspx");
const OR_PRODUCERS = s(
  "Oregon DEQ, producers of covered products",
  "https://www.oregon.gov/deq/recycling/Pages/Producers-of-Covered-Products.aspx",
  "Beginning with May 31, 2026, supply data for the prior year are due to CAA on or before May 31 of each year.",
);
const OR_OPINION = s(
  "NAW v. Feldon, D. Or. 3:25-cv-01334, opinion of 16 November 2026",
  "https://app.midpage.ai/document/national-association-of-wholesaler-distributors--f3cd489c-4814-44a4-afb0-a1d2b59e9839",
  "No stay or injunction pending appeal, however, will be effective until the Court has approved and received the required bond.",
);
const OR_DOCKET = s(
  "NAW v. Feldon, docket (CourtListener copy)",
  "https://www.courtlistener.com/docket/70967634/national-association-of-wholesaler-distributors-v-feldon/",
);

export const RULES: readonly StateRule[] = [
  {
    code: "CA",
    name: "California",
    law: {
      name: "Plastic Pollution Prevention and Packaging Producer Responsibility Act (SB 54)",
      citation: "Public Resources Code §42040 onward",
      source: CA_EPR_PAGE,
    },
    pro: { name: "Circular Action Alliance", url: "https://circularactionalliance.org/california/" },
    threshold: {
      usd: 1_000_000,
      basis: "state_sales",
      plain: "California exempts brands with less than $1 million of gross sales in California in the most recent calendar year.",
      source: CA_42060,
    },
    claimingExemption: {
      plain:
        "The exemption isn't automatic. You register with CalRecycle and apply with records of your California sales, and it lasts two years. Circular Action Alliance won't apply for you. Even when exempt, your packaging must be recyclable or compostable from 1 January 2032.",
      source: CA_REGS,
    },
    exemptions: [
      {
        id: "excluded_products",
        question:
          "Is everything you sell one of these: prescription drugs or medical devices, animal medicines, infant formula, medical food, pesticides regulated under federal pesticide law (FIFRA), paint, or drinks that carry a California redemption value?",
        ifYes:
          "California's law doesn't count the packaging of those products. If only part of your range is on that list, the rest still counts.",
        source: CA_42041,
      },
      {
        id: "on_farm",
        question: "Do you grow or raise your product, harvest it and pack it on the same farm?",
        ifYes: "California doesn't treat a business that grows, harvests and packs on the farm where the product was raised as a producer.",
        source: CA_42041,
      },
    ],
    dates: [
      {
        date: "2026-06-01",
        what: "Register with CalRecycle and apply to join Circular Action Alliance, with your 2023 packaging figures.",
        source: CA_REGS,
        note: "A brand that first becomes a producer after 1 January 2027 has six months to do the same.",
      },
      {
        date: "2027-01-01",
        what: "No selling packaged products into California unless you're in an approved producer plan.",
        source: CA_42051,
      },
      {
        date: "2027-01",
        what: "Circular Action Alliance's first fee invoice: half the 2027 fee in January, half in July, based on 2025 figures. It marks the rates preliminary until the state approves its plan.",
        source: CAA_CA_FEES,
      },
      {
        date: "2027-05-31",
        what: "Annual report to Circular Action Alliance: what you sold into California in 2026 and the packaging on it.",
        source: CAA_REPORTING_POLICY,
        note: "This date comes from Circular Action Alliance's policy, not from a California page. See the disagreement below.",
      },
      {
        date: "2032-01-01",
        what: "All packaging sold into California must be recyclable or compostable. This applies to exempt small brands too.",
        source: CA_42060,
      },
    ],
    disputes: [
      {
        topic: "when California's rules start",
        positions: [
          { says: "The law says brands had to join a producer group by 1 January 2024, and can't sell outside an approved plan from 1 January 2027.", source: CA_42051 },
          { says: "The regulations, in force since 1 May 2026, set registration for 1 June 2026.", source: CA_REGS },
          { says: "Circular Action Alliance filed its revised plan on 13 October 2026 and expects the state's decision on 28 December 2026. Its fees stay preliminary until then.", source: CAA_CA_PAGE },
          { says: "One law firm wrote in May 2026 that early fees would be invoiced in mid-2026. We found no CalRecycle or Circular Action Alliance page that confirms it.", source: HK_2026 },
        ],
        meanwhile:
          "These don't cancel each other out. If you sell more than $1 million a year into California and haven't registered, the 1 June 2026 date has already passed.",
      },
      {
        topic: "31 May or 1 July for the yearly report",
        positions: [
          { says: "Circular Action Alliance wants each year's report by 31 May, covering the year before.", source: CAA_REPORTING_POLICY },
          { says: "The regulation sets 1 July each year for reports to CalRecycle.", source: CA_REGS },
          { says: "A November 2026 law-firm summary calls 31 May 2027 the anticipated deadline for brands reporting through Circular Action Alliance.", source: TONKON_2026 },
        ],
        meanwhile:
          "Both can hold: brands report to Circular Action Alliance by 31 May, and it reports to the state by 1 July. Plan on 31 May 2027 if you report through Circular Action Alliance.",
      },
      {
        topic: "the court challenge to California's rules",
        positions: [
          { says: "Seventeen states and a wholesalers' association sued in June 2026. On 4 December 2026 the court moved the hearing on pausing the rules to 5 February 2027. There's no ruling yet.", source: CA_DOCKET },
          { says: "A November 2026 law-firm summary still gives the hearing as 15 January 2027. The court's own order moved it.", source: TONKON_2026 },
        ],
        meanwhile: "No court has paused California's rules. Until one does, the dates above stand.",
      },
    ],
    penalty: {
      plain:
        "California can fine up to $50,000 a day for each violation, or up to $25,000 a day for a small business, starting 30 days after it tells you about the problem.",
      source: CA_42081,
    },
  },
  {
    code: "CO",
    name: "Colorado",
    law: {
      name: "Producer Responsibility Program for Statewide Recycling Act (HB22-1355)",
      citation: "Colorado Revised Statutes §25-17-701 onward",
      source: CO_PAGE,
    },
    pro: { name: "Circular Action Alliance", url: "https://circularactionalliance.org/colorado/" },
    threshold: {
      usd: 5_779_297,
      basis: "gross_revenue",
      plain:
        "Colorado exempts brands with less than $5,779,297 of revenue, counted everywhere and not only in Colorado, in the previous calendar year. The law says $5 million and the state raises it with inflation each 1 July. This figure has applied since 1 July 2026.",
      source: CO_FAQ,
    },
    claimingExemption: {
      plain: "Exempt brands file nothing with Colorado, but the state can ask you to prove the exemption, so keep the figures that show it.",
      source: CO_FAQ,
    },
    exemptions: [
      {
        id: "under_one_ton",
        question: "Did the products you sold into Colorado last year come in less than one ton (2,000 lb) of packaging and paper in total?",
        ifYes: "Colorado exempts brands that used less than one ton of packaging and paper for products sold into the state in the previous calendar year.",
        source: CO_713,
      },
      {
        id: "single_food_business",
        question: "Are you a single restaurant or food business at one location, licensed in Colorado as a retail food establishment?",
        ifYes: "Colorado exempts a single licensed retail food business at one location. A restaurant with several locations selling its own branded packaging doesn't qualify.",
        source: CO_713,
      },
      {
        id: "nonprofit",
        question: "Are you a nonprofit organization?",
        ifYes: "Colorado exempts nonprofit organizations.",
        source: CO_713,
      },
      {
        id: "excluded_products",
        question:
          "Is everything you sell one of these: drugs, medical devices or dietary supplements regulated by the FDA, pesticides regulated under federal pesticide law (FIFRA), infant formula or medical food?",
        ifYes:
          "Colorado doesn't count the packaging that holds those products. Colorado reads that narrowly: outer cartons and shipping boxes can still count.",
        source: CO_703,
      },
    ],
    dates: [
      {
        date: "2025-07-01",
        what: "No selling packaged products into Colorado unless you take part in the program.",
        source: CO_708,
      },
      {
        date: "2027-01",
        what: "Circular Action Alliance invoices 2027 dues, based on 2025 figures.",
        source: CAA_FEE_WEBINAR,
      },
      {
        date: "2027-05-31",
        what: "Annual report to Circular Action Alliance: what you sold into Colorado in 2026 and the packaging on it.",
        source: CAA_REPORTING_POLICY,
        note: "Colorado's own pages give no date and defer to Circular Action Alliance, which sets 31 May each year.",
      },
      {
        date: "2027-07-01",
        what: "Colorado resets the revenue threshold for inflation, and a rule change to the threshold is under way.",
        source: CO_PAGE,
      },
    ],
    disputes: [],
  },
  {
    code: "OR",
    name: "Oregon",
    law: {
      name: "Plastic Pollution and Recycling Modernization Act (SB 582)",
      citation: "Oregon Revised Statutes §459A.860 onward",
      source: OR_ORS,
    },
    pro: { name: "Circular Action Alliance", url: "https://circularactionalliance.org/producer-resource-center/" },
    threshold: {
      usd: 5_000_000,
      basis: "gross_revenue",
      plain:
        "Oregon exempts brands with less than $5 million of gross revenue in their most recent financial year. Oregon's environment department counts revenue everywhere, not only in Oregon, and adds a parent company and its subsidiaries together.",
      source: OR_FAQ,
    },
    claimingExemption: {
      plain:
        "An exempt brand doesn't register, report or pay. Oregon's environment department suggests brands close to the threshold register anyway.",
      source: OR_EXEMPTIONS_PAGE,
    },
    exemptions: [
      {
        id: "under_one_metric_ton",
        question: "Did you sell less than one metric ton (about 2,205 lb) of packaging, paper and food serviceware into Oregon last calendar year?",
        ifYes: "Oregon exempts brands that sold less than one metric ton of covered products into the state in the most recent calendar year.",
        source: OR_ORS,
      },
      {
        id: "single_shop",
        question: "Do you run a single shop with no online sales, not part of a franchise or chain?",
        ifYes: "Oregon exempts a business with a single shop, no online sales, and no franchise or chain behind it.",
        source: OR_ORS,
      },
      {
        id: "nonprofit",
        question: "Are you a nonprofit organization?",
        ifYes: "Oregon exempts nonprofit organizations.",
        source: OR_ORS,
      },
      {
        id: "excluded_products",
        question:
          "Is everything you sell one of these: prescription or over-the-counter drugs, animal medicines, infant formula, medical food, or drinks under Oregon's bottle deposit law?",
        ifYes:
          "Oregon doesn't count the packaging of those products. For bottle-deposit drinks only the container itself is left out. You leave these out of your report rather than applying for anything.",
        source: OR_FAQ,
      },
    ],
    dates: [
      {
        date: "2025-07-01",
        what: "Oregon's program started and Circular Action Alliance began charging fees.",
        source: OR_PRODUCERS,
      },
      {
        date: "2027-01",
        what: "Circular Action Alliance invoices 2027 fees, based on 2025 figures.",
        source: CAA_FEE_WEBINAR,
      },
      {
        date: "2027-05-31",
        what: "Annual report to Circular Action Alliance: what you sold into Oregon in 2026 and the packaging on it.",
        source: OR_PRODUCERS,
      },
    ],
    disputes: [
      {
        topic: "where the court challenge stands",
        positions: [
          { says: "The National Association of Wholesaler-Distributors sued Oregon in July 2025. After a trial, the court upheld the law on 27 August 2026, which ended an earlier injunction. The association has appealed.", source: OR_OPINION },
          { says: "On 16 November 2026 the court paused the law again for the association's members while the appeal runs, but only once it approves and receives a bond from them.", source: OR_OPINION },
          { says: "The court's docket shows no bond approved as of 16 December 2026, so that pause hadn't started.", source: OR_DOCKET },
        ],
        meanwhile:
          "If you aren't a member of that association, the case doesn't change anything for you. If you are, check whether the bond has been approved before you hold off on anything.",
      },
    ],
    penalty: {
      plain: "Oregon can fine a brand up to $25,000 a day for failing to register.",
      source: OR_PRODUCERS,
    },
  },
];
