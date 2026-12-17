// CAA's published fee and dues rates, as data. Every row names the document
// and page it came from, and every document the day we read it. When CAA
// revises a schedule, add a new source and new rows with a later
// effectiveFrom; don't edit the old ones. The loader closes them, and older
// estimates can still be rerun as of their date.
//
// Rates are dollars per pound unless the column says otherwise. They are
// transcribed by hand from the PDFs; rate-data.test.ts checks the shape, not
// the figures, so re-read the page when you change one.

export type State = "CA" | "CO" | "OR";
export const STATES: readonly State[] = ["CA", "CO", "OR"];
export const STATE_NAMES: Record<State, string> = { CA: "California", CO: "Colorado", OR: "Oregon" };

export interface FeeSource {
  id: string;
  state: State;
  programYear: number;
  title: string;
  url: string;
  publishedOn: string;
  readOn: string;
  note?: string;
}

export interface RateRow {
  state: State;
  key: string;
  /** The code CAA prints beside the category, where it prints one (California). */
  code?: string;
  name: string;
  programYear: number;
  perLb: number;
  /** California, categories with a plastic component: $/lb of the plastic. */
  reusePerLb?: number;
  ppmfPerLb?: number;
  /** California, categories with a plastic component: $ per plastic component. */
  ppmfPerUnit?: number;
  sourceId: string;
  page: number;
  effectiveFrom: string;
}

export interface FlatTier {
  state: "CO" | "OR";
  programYear: number;
  tonUnit: "metric" | "short";
  minTons: number;
  maxTons: number;
  fee: number;
  condition?: string;
  sourceId: string;
  page: number;
  effectiveFrom: string;
}

export const SOURCES: FeeSource[] = [
  {
    id: "caa-ca-2027-fees",
    state: "CA",
    programYear: 2027,
    title: "2027 California Producer Fees Schedule, Circular Action Alliance",
    url: "https://circularactionalliance.org/wp-content/uploads/2026/11/CA-2027FeeSchedule_1126-1.pdf",
    publishedOn: "2026-10-01",
    readOn: "2026-12-17",
    note: "CAA: \"California 2027 fee rates remain preliminary pending regulatory approval of the California program plan and should be considered non-binding until that process is complete.\" (p. 2)",
  },
  {
    id: "caa-co-2027-dues",
    state: "CO",
    programYear: 2027,
    title: "2027 Colorado Producer Dues Schedule, Circular Action Alliance",
    url: "https://circularactionalliance.org/wp-content/uploads/2026/11/CO-2027DuesSchedule_1126.pdf",
    publishedOn: "2026-10-01",
    readOn: "2026-12-17",
    note: "Final Dues column, which already includes the passive eco-modulation factors (p. 4).",
  },
  {
    id: "caa-or-2027-fees",
    state: "OR",
    programYear: 2027,
    title: "2027 Oregon Producer Fees Schedule, Circular Action Alliance",
    url: "https://circularactionalliance.org/wp-content/uploads/2026/11/OR-2027FeeSchedule_1126.pdf",
    publishedOn: "2026-10-01",
    readOn: "2026-12-17",
    note: "Final Fee Rate column: base rate less the reserve drawdowns CAA applied for 2027. Some are below zero.",
  },
];

const CA = "caa-ca-2027-fees";
const CO = "caa-co-2027-dues";
const OR = "caa-or-2027-fees";
const FROM = "2026-10-01";

// California: [CAA code without the "25_" data-year prefix, CAA's name, Total Base Fees $/lb, page].
// Codes ending in P are "with plastic component" and also carry the reuse
// investment fee ($0.03/lb), the PPMF weight fee ($0.26/lb) and the PPMF
// component fee ($0.001 per component), all on the plastic. Same on every P row.
const CA_ROWS: [string, string, number, number][] = [
  ["G1N", "Glass - Bottles and Jars w/o plastic component", 0.02, 2],
  ["G1P", "Glass - Bottles and Jars w/plastic component", 0.02, 2],
  ["G2N", "Glass - Other Forms w/o plastic component", 0.14, 2],
  ["G2P", "Glass - Other Forms w/plastic component", 0.14, 2],
  ["G3N", "Glass - Small - Two or more sides measuring 2\" or less w/o plastic component", 0.02, 2],
  ["G3P", "Glass - Small - Two or more sides measuring 2\" or less w/ plastic component", 0.02, 2],
  ["C1N", "Ceramic - All Forms w/o plastic component", 0.26, 2],
  ["C1P", "Ceramic - All Forms w/plastic component", 0.26, 2],
  ["C2N", "Ceramic - Small - Two or more sides measuring 2\" or less w/o plastic component", 0.26, 2],
  ["C2P", "Ceramic - Small - Two or more sides measuring 2\" or less w/ plastic component", 0.26, 2],
  ["M1N", "Aluminum - Non-aerosol Container w/o plastic component", 0.01, 2],
  ["M1P", "Aluminum - Non-aerosol Container w/plastic component", 0.01, 2],
  ["M2N", "Aluminum - Foil sheets w/o plastic component", 0.17, 2],
  ["M2P", "Aluminum - Foil sheets w/plastic component", 0.17, 2],
  ["M3N", "Aluminum - Foil Molded Containers w/o plastic component", 0.11, 2],
  ["M3P", "Aluminum - Foil Molded Containers w/plastic component", 0.11, 2],
  ["M4P", "Aluminum - Aerosol Can w/plastic component", 0.08, 2],
  ["M5N", "Aluminum - Other Forms w/o plastic component", 0.16, 2],
  ["M5P", "Aluminum - Other Forms w/plastic component", 0.16, 2],
  ["M6N", "Tin/Steel/Bimetal - Non-aerosol Container w/o plastic component", 0.02, 2],
  ["M6P", "Tin/Steel/Bimetal - Non-aerosol Container w/ plastic component", 0.02, 2],
  ["M7P", "Tin/Steel/Bimetal - Aerosol Can w/plastic component", 0.08, 2],
  ["M8N", "Tin/Steel/Bimetal - Other Forms w/o plastic component", 0.05, 2],
  ["M8P", "Tin/Steel/Bimetal - Other Forms w/plastic component", 0.05, 3],
  ["M9N", "Other Nonferrous - All Forms w/o plastic component", 0.19, 3],
  ["M9P", "Other Nonferrous - All Forms w/plastic component", 0.19, 3],
  ["M10N", "Other Ferrous - All Forms w/o plastic component", 0.16, 3],
  ["M10P", "Other Ferrous - All Forms w/plastic component", 0.16, 3],
  ["M12N", "Metal - Small - Two or more sides measuring 2\" or less w/o plastic component", 0.17, 3],
  ["M12P", "Metal - Small - Two or more sides measuring 2\" or less w/plastic component", 0.26, 3],
  ["PF1N", "Paper/Fiber - Kraft Paper - All Forms w/o plastic component", 0.02, 3],
  ["PF1P", "Paper/Fiber - Kraft Paper - All Forms w/ plastic component", 0.02, 3],
  ["PF14N", "Paper/Fiber - Molded Fiber - All Forms w/o plastic component", 0.02, 3],
  ["PF14P", "Paper/Fiber - Molded Fiber - All Forms w/ plastic component", 0.08, 3],
  ["PF15P", "Paper/Fiber - Aseptic Cartons", 0.07, 3],
  ["PF5P", "Paper/Fiber - Gable-top Cartons", 0.07, 3],
  ["PF7P", "Paper/Fiber - Multi-Material Laminate - Other Forms w/plastic component", 0.17, 3],
  ["PF8N", "Paper/Fiber - Waxed Cardboard w/o plastic component", 0.04, 3],
  ["PF8P", "Paper/Fiber - Waxed Cardboard w/plastic component", 0.19, 3],
  ["PF9N", "Paper/Fiber - Cardboard w/o plastic component", 0.03, 3],
  ["PF9P", "Paper/Fiber - Cardboard w/plastic component", 0.03, 3],
  ["PF10N", "Paper/Fiber - Paperboard - All Forms w/o plastic component", 0.02, 3],
  ["PF10P", "Paper/Fiber - Paperboard - All Forms w/ plastic component", 0.05, 3],
  ["PF17P", "Paper/Fiber - Multi-Material Laminate - Paperboard with a Plastic Coating/Lining", 0.07, 3],
  ["PF11N", "Paper/Fiber - White Paper - All Forms w/o plastic component", 0.03, 3],
  ["PF11P", "Paper/Fiber - White Paper - All Forms w/ plastic component", 0.03, 3],
  ["PF12N", "Paper/Fiber - Other/Mixed Paper - All Forms w/o plastic component", 0.03, 3],
  ["PF12P", "Paper/Fiber - Other/Mixed Paper - All Forms w/plastic component", 0.03, 3],
  ["PF16N", "Paper/Fiber - Small - Two or more sides measuring 2\" or less w/o plastic component", 0.04, 4],
  ["PF16P", "Paper/Fiber - Small - Two or more sides measuring 2\" or less w/plastic component", 0.26, 4],
  ["P1P", "PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)", 0.12, 4],
  ["P2P", "PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)", 0.13, 4],
  ["P38P", "PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs", 0.15, 4],
  ["P39P", "PET (#1) - Other Rigid Items", 0.19, 4],
  ["P6P", "HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)", 0.10, 4],
  ["P7P", "HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)", 0.13, 4],
  ["P8P", "HDPE (#2) - Pails & Buckets", 0.16, 4],
  ["P40P", "HDPE (#2) - Other Rigid Items", 0.13, 4],
  ["P11P", "PVC (#3) - Rigid Items", 0.26, 4],
  ["P13P", "LDPE (#4) - Bottles, Jugs and Jars", 0.20, 4],
  ["P14P", "LDPE (#4) - Other Rigid Items", 0.20, 4],
  ["P17P", "PP (#5) - Bottles, Jugs and Jars", 0.16, 4],
  ["P41P", "PP (#5) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs", 0.12, 4],
  ["P19P", "PP (#5) - Utensils", 0.18, 4],
  ["P20P", "PP (#5) - Other Rigid Items", 0.14, 4],
  ["P23P", "PS (#6) - Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers", 0.14, 4],
  ["P42P", "PS (#6) - Other Expanded/Foamed Forms", 0.15, 4],
  ["P27P", "PS (#6) - Utensils", 0.26, 4],
  ["P43P", "PS (#6) - Solid Hinged Containers, Plates, Cups, Tubs, Trays, and Other Solid Containers", 0.12, 4],
  ["P44P", "Plastics and Polymers Designed for Compostability - Rigid Items", 0.08, 4],
  ["P35P", "Other/Mixed Plastics - Rigid Items", 0.26, 4],
  ["P5P", "PET (#1) - Flexible and Film Items", 0.25, 4],
  ["P10P", "HDPE (#2) - Flexible and Film Items", 0.26, 4],
  ["P12P", "PVC (#3) - Flexible and Film Items", 0.30, 4],
  ["P15P", "LDPE (#4) - Clear Non-Bag Film", 0.25, 4],
  ["P16P", "LDPE (#4) - Other Flexible and Film Items", 0.24, 4],
  ["P21P", "PP (#5) - Clear Non-Bag Film", 0.27, 4],
  ["P22P", "PP (#5) - Other Flexible and Film Items", 0.27, 4],
  ["P29P", "PS (#6) - Flexible and Film Items", 0.30, 4],
  ["P45P", "Plastics and Polymers Designed for Compostability - Flexible and Film Items", 0.24, 5],
  ["P46P", "Multi-Material Laminate - Pouches and Envelopes", 0.25, 5],
  ["P33P", "Multi-Material Laminate - Other Forms", 0.24, 5],
  ["P34P", "Other/Mixed Plastics - Textiles", 0.27, 5],
  ["P36P", "Other/Mixed Plastics - Flexible and Film Items", 0.24, 5],
  ["P47P", "Plastic - Small - Two or more sides measuring 2\" or less", 0.19, 5],
  ["WO1N", "Wood/Organics - All Untreated Forms w/o plastic component", 0.03, 5],
  ["WO1P", "Wood/Organics - All Untreated Forms w/ plastic component", 0.18, 5],
  ["WO2N", "Wood/Organics - All Treated or Painted Forms w/o plastic component", 0.18, 5],
  ["WO2P", "Wood/Organics - All Treated or Painted Forms w/plastic component", 0.18, 5],
  ["WO3N", "Wood/Organics - Textiles w/o plastic component", 0.18, 5],
  ["WO3P", "Wood/Organics - Textiles w/plastic component", 0.18, 5],
  ["WO4N", "Wood/Organics - Other Forms w/o plastic component", 0.03, 5],
  ["WO4P", "Wood/Organics - Other Forms w/plastic component", 0.18, 5],
  ["WO6N", "Wood/Organics - Small - Two or more sides measuring 2\" or less w/o plastic component", 0.03, 5],
  ["WO6P", "Wood/Organics - Small - Two or more sides measuring 2\" or less w/plastic component", 0.18, 5],
];

// Oregon: [our key, CAA's name, Final Fee Rate $/lb, page].
const OR_ROWS: [string, string, number, number][] = [
  ["newspapers", "Newspapers", 0.01, 2],
  ["newsprint", "Newsprint (inserts and circulars)", 0.01, 2],
  ["magazines", "Magazines, Catalogs and Directories", 0.01, 2],
  ["paper-general-use", "Paper for General Use", 0.01, 2],
  ["other-printed", "Other Printed Materials", 0.01, 2],
  ["glass-containers", "Glass Bottles and Jars & Other Containers", 0.00, 2],
  ["ceramic", "Ceramic - All Forms", 0.83, 2],
  ["aluminum-containers", "Aluminum Containers", -0.09, 2],
  ["aluminum-foil-molded", "Aluminum Foil and Molded Containers", 0.11, 2],
  ["aluminum-aerosol", "Aluminum Aerosol Containers", 0.33, 2],
  ["aluminum-other", "Aluminum - Other Forms", 0.34, 2],
  ["steel-containers", "Steel Containers", 0.04, 2],
  ["steel-aerosol", "Steel Aerosol Containers", 0.33, 2],
  ["steel-other", "Steel - Other Forms", 0.34, 2],
  ["metal-small", "Metal - Small Format", 0.07, 2],
  ["pressurized-cylinders", "Pressurized cylinders", 0.36, 2],
  ["cartons", "Aseptic and Gable-top Cartons", 0.03, 2],
  ["kraft", "Kraft Paper", 0.02, 2],
  ["corrugated", "Corrugated Cardboard", 0.02, 2],
  ["corrugated-transport", "Corrugated Cardboard (Tertiary/transport) non-consumer", 0.00, 2],
  ["paperboard", "Paperboard", 0.05, 2],
  ["polycoated-paperboard", "Polycoated Paperboard", 0.34, 2],
  ["paper-laminates", "Other Paper Laminates", 0.32, 2],
  ["molded-pulp-serviceware", "Other Paper Packaging - Molded Pulp Food Serviceware", 0.43, 2],
  ["other-paper", "Other Paper Packaging", 0.05, 2],
  ["paper-small", "Paper - Small Format", 0.15, 2],
  ["pet-bottles-clear", "PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)", 0.19, 2],
  ["pet-bottles-color", "PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)", 0.53, 2],
  ["pet-tubs", "PET (#1) - Tubs", 0.21, 2],
  ["pet-thermoformed", "PET (#1) - Thermoformed Containers, Cups, Plates, Trays", 0.29, 3],
  ["pet-lids", "PET (#1) - Lids", 0.39, 3],
  ["pet-other-rigid", "PET (#1) - Other Rigid Items", 0.48, 3],
  ["hdpe-bottles-clear", "HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)", -0.04, 3],
  ["hdpe-bottles-color", "HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)", 0.20, 3],
  ["hdpe-pails", "HDPE (#2) - Pails & Buckets", 0.10, 3],
  ["hdpe-tubs", "HDPE (#2) - Tubs, Nursery (plant) pots & trays", 0.18, 3],
  ["hdpe-handles-lids", "HDPE (#2) - Package Handles, Lids", 0.13, 3],
  ["hdpe-other-rigid", "HDPE (#2) - Other Rigid Items", 0.51, 3],
  ["pvc-rigid", "PVC (#3) - Rigid Items", 0.44, 3],
  ["ldpe-bottles", "LDPE (#4) - Bottles, Jugs and Jars", 0.51, 3],
  ["ldpe-lids", "LDPE (#4) - Lids", 0.13, 3],
  ["ldpe-other-rigid", "LDPE (#4) - Other Rigid Items", 0.51, 3],
  ["pp-bottles", "PP (#5) - Bottles, Jugs and Jars", 0.21, 3],
  ["pp-tubs", "PP (#5) - Tubs, Pails and Buckets, Nursery (plant) pots & trays", 0.11, 3],
  ["pp-lids", "PP (#5) - Lids", 0.13, 3],
  ["pp-other-containers", "PP (#5) - Other Rigid Containers, Cups, Plates, Trays (non-nursery (plant))", 0.40, 3],
  ["pp-other-rigid", "PP (#5) - Other Rigid Items", 0.51, 3],
  ["ps-foam-containers", "PS (#6) Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers", 0.74, 3],
  ["ps-white-cushioning", "PS (#6) White Expanded/Foamed Cushioning", 0.59, 3],
  ["ps-colored-cushioning", "PS (#6) Colored Expanded/Foamed Cushioning", 0.74, 3],
  ["ps-rigid", "PS (#6) Rigid Non-Expanded", 0.44, 3],
  ["pla-rigid", "PLA, PHA, PHB - Rigid Items", 0.44, 3],
  ["other-rigid-plastic", "Other/Mixed Rigid Plastic", 0.44, 3],
  ["pe-flexible", "HDPE (#2)/LDPE (#4) Flexible and Film Items", 0.12, 3],
  ["pe-pallet-wrap", "HDPE (#2)/LDPE (#4) (Pallet Wrap) non-consumer", 0.12, 3],
  ["pp-flexible", "PP (#5) Flexible and Film Items", 0.56, 3],
  ["pla-flexible", "PLA, PHA, PHB - Flexible and Film Items", 0.56, 3],
  ["other-flexible", "Plastic Laminates and Other Flexible Plastic Packaging", 0.56, 3],
  ["plastic-small-caps", "Plastic - Small Format - PE and PP caps and lids, HDPE package handles", 0.41, 3],
  ["plastic-small", "Plastic - Small Format", 0.78, 3],
  ["plastic-hazardous", "Plastic containers for motor oil, antifreeze, or other automotive fluids, pesticides or herbicides, or other hazardous materials (flammable, corrosive, reactive, toxic)", 0.48, 3],
  ["wood", "Wood and Other Organic Materials", 0.48, 3],
];

// Colorado: [our key, CAA's name, Final Dues $/lb, page].
const CO_ROWS: [string, string, number, number][] = [
  ["newspapers", "Newspapers", 0.08, 2],
  ["newsprint", "Newsprint (inserts and circulars)", 0.08, 2],
  ["magazines", "Magazines and Catalogs & Directories", 0.08, 2],
  ["paper-general-use", "Paper for General Use", 0.08, 2],
  ["other-printed", "Other Printed Materials", 0.08, 2],
  ["glass-containers", "Glass Bottles and Jars & Other Containers", 0.05, 2],
  ["ceramic", "Ceramic - All Forms", 0.55, 2],
  ["aluminum-containers", "Aluminum Containers", 0.05, 2],
  ["aluminum-foil-molded", "Aluminum Foil and Molded Containers", 0.39, 2],
  ["aluminum-aerosol", "Aluminum Aerosol Containers", 0.17, 2],
  ["aluminum-other", "Aluminum - Other Forms", 0.39, 2],
  ["steel-containers", "Steel Containers", 0.11, 2],
  ["steel-aerosol", "Steel Aerosol Containers", 0.17, 2],
  ["steel-other", "Steel - Other Forms", 0.41, 2],
  ["metal-small", "Metal - Small Format", 0.33, 2],
  ["pressurized-cylinders", "Pressurized Cylinders", 0.43, 2],
  ["cartons", "Aseptic and Gable-top Cartons", 0.14, 2],
  ["kraft", "Kraft Paper", 0.09, 2],
  ["corrugated", "Corrugated Cardboard", 0.10, 2],
  ["waxed-corrugated", "Waxed Corrugated Cardboard", 0.32, 2],
  ["paperboard", "Paperboard", 0.09, 2],
  ["polycoated-paperboard", "Polycoated Paperboard", 0.25, 2],
  ["paper-laminates", "Other Paper Laminates", 0.36, 2],
  ["molded-pulp-serviceware", "Other Paper Packaging - Molded Pulp Food Serviceware", 0.35, 2],
  ["other-paper", "Other Paper Packaging", 0.15, 2],
  ["paper-small", "Paper - Small Format", 0.21, 2],
  ["pet-bottles-clear", "PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)", 0.18, 2],
  ["pet-bottles-color", "PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)", 0.42, 2],
  ["pet-containers-clear", "PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs (Clear/Natural)", 0.19, 2],
  ["pet-containers-color", "PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs (Pigmented/Color)", 0.44, 2],
  ["pet-other-rigid", "PET (#1) - Other Rigid Items", 0.45, 2],
  ["hdpe-bottles-clear", "HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)", 0.22, 2],
  ["hdpe-bottles-color", "HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)", 0.27, 3],
  ["hdpe-pails", "HDPE (#2) - Pails & Buckets", 0.32, 3],
  ["hdpe-tubs", "HDPE (#2) - Tubs", 0.25, 3],
  ["hdpe-nursery", "HDPE (#2) - Nursery (plant) pots & trays", 0.40, 3],
  ["hdpe-squeeze-tubes", "HDPE (#2) - Squeeze Tubes", 0.69, 3],
  ["hdpe-other-rigid", "HDPE (#2) - Other Rigid Items", 0.35, 3],
  ["pvc-rigid", "PVC (#3) - Rigid Items", 0.81, 3],
  ["ldpe-bottles", "LDPE (#4) - Bottles, Jugs and Jars", 0.43, 3],
  ["ldpe-other-rigid", "LDPE (#4) - Other Rigid Items", 0.59, 3],
  ["pp-bottles", "PP (#5) - Bottles, Jugs and Jars", 0.21, 3],
  ["pp-containers", "PP (#5) - Containers, Cups, Lids, Plates, Trays, Tubs", 0.21, 3],
  ["pp-nursery", "PP (#5) - Nursery (plant) pots & trays", 0.40, 3],
  ["pp-squeeze-tubes", "PP (#5) - Squeeze Tubes", 0.58, 3],
  ["pp-other-rigid", "PP (#5) - Other Rigid Items", 0.25, 3],
  ["ps-foam-containers", "PS (#6) - Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers", 2.09, 3],
  ["ps-white-cushioning", "PS (#6) - White Expanded/Foamed Cushioning", 1.90, 3],
  ["ps-colored-cushioning", "PS (#6) - Colored Expanded/Foamed Cushioning", 2.09, 3],
  ["ps-rigid", "PS (#6) - Rigid Non-Expanded", 0.77, 3],
  ["other-rigid-plastic", "Other/Mixed Rigid Plastic", 0.77, 3],
  ["pe-flexible", "HDPE (#2)/LDPE (#4) Flexible and Film Items", 0.62, 3],
  ["pp-flexible", "PP (#5) Flexible and Film Items", 0.69, 3],
  ["other-flexible", "Plastic Laminates and Other Flexible Plastic Packaging", 0.78, 3],
  ["plastic-small", "Plastic - Small Format", 0.66, 3],
  ["plastic-hazardous", "Plastic Packaging - Hazardous or Special Products", 0.66, 3],
  ["wood", "Wood and Other Organic Materials", 0.88, 3],
  ["compostable-paper", "Paper - Certified to ASTM D8410-22", 0.27, 3],
  ["compostable-coated", "Plastic and Polymer Coated Substrates - Certified to ASTM D6868-21", 0.27, 3],
  ["compostable-rigid", "Rigid Plastic - Certified to ASTM D6400-23", 0.27, 3],
  ["compostable-flexible", "Flexible Plastic - Certified to ASTM D6400-23", 0.27, 3],
];

export const RATES: RateRow[] = [
  ...CA_ROWS.map(([key, name, perLb, page]): RateRow => {
    const withPlastic = key.endsWith("P");
    return {
      state: "CA", key, code: `25_${key}`, name, programYear: 2027, perLb,
      ...(withPlastic ? { reusePerLb: 0.03, ppmfPerLb: 0.26, ppmfPerUnit: 0.001 } : {}),
      sourceId: CA, page, effectiveFrom: FROM,
    };
  }),
  ...OR_ROWS.map(([key, name, perLb, page]): RateRow => ({ state: "OR", key, name, programYear: 2027, perLb, sourceId: OR, page, effectiveFrom: FROM })),
  ...CO_ROWS.map(([key, name, perLb, page]): RateRow => ({ state: "CO", key, name, programYear: 2027, perLb, sourceId: CO, page, effectiveFrom: FROM })),
];

// Oregon p. 4: "Producers who supply 10 tons or less of covered materials into
// the state are eligible to pay flat dues". The asterisk on the first two
// tiers reads "These flat fee tiers are also available to producers with over
// $10 million in gross revenues", so the upper two are not.
// Colorado p. 4: same wording, short tons.
const OR_OVER_10M = "Not open to producers with more than $10 million in gross revenue (CAA's note on this tier).";
export const FLAT_TIERS: FlatTier[] = [
  { state: "OR", programYear: 2027, tonUnit: "metric", minTons: 1, maxTons: 2.5, fee: 700, sourceId: OR, page: 4, effectiveFrom: FROM },
  { state: "OR", programYear: 2027, tonUnit: "metric", minTons: 2.5, maxTons: 5, fee: 1300, sourceId: OR, page: 4, effectiveFrom: FROM },
  { state: "OR", programYear: 2027, tonUnit: "metric", minTons: 5, maxTons: 7.5, fee: 2200, condition: OR_OVER_10M, sourceId: OR, page: 4, effectiveFrom: FROM },
  { state: "OR", programYear: 2027, tonUnit: "metric", minTons: 7.5, maxTons: 10, fee: 3100, condition: OR_OVER_10M, sourceId: OR, page: 4, effectiveFrom: FROM },
  { state: "CO", programYear: 2027, tonUnit: "short", minTons: 1, maxTons: 2.5, fee: 900, sourceId: CO, page: 4, effectiveFrom: FROM },
  { state: "CO", programYear: 2027, tonUnit: "short", minTons: 2.5, maxTons: 5, fee: 1800, sourceId: CO, page: 4, effectiveFrom: FROM },
  { state: "CO", programYear: 2027, tonUnit: "short", minTons: 5, maxTons: 7.5, fee: 2900, sourceId: CO, page: 4, effectiveFrom: FROM },
  { state: "CO", programYear: 2027, tonUnit: "short", minTons: 7.5, maxTons: 10, fee: 4100, sourceId: CO, page: 4, effectiveFrom: FROM },
];

/** Category keys each state's rate data knows, for checking a hand-picked category. */
export function categoryKeys(state: State): Map<string, string> {
  return new Map(RATES.filter((r) => r.state === state).map((r) => [r.key, r.name]));
}
