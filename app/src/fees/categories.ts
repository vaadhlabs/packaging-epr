// Which CAA reporting category a supplier's component falls in, per state.
//
// The spec form asks for material and kind of item. CAA's categories also
// turn on two things it doesn't ask: whether two or more sides measure 2
// inches or less (small format), and for some plastics whether the plastic is
// clear. Those are component facts we record once. Where even the facts can't
// decide (polystyrene foam or solid, paper laminate or plastic laminate,
// "something else"), the answer is a category picked by hand with a reason.
//
// Each component is reported on its own: California's statute defines
// packaging as "any separable and distinct material component" (PRC 42041(s),
// as quoted in CAA's California covered materials guidance, May 2026, p. 9).
// So a glass jar and its plastic lid are two lines, and the jar takes the
// "w/o plastic component" category.

import type { Material, Format } from "../shared/spec-options.ts";
import type { State } from "./rate-data.ts";

export interface ComponentFacts {
  small: boolean | null;
  clear: boolean | null;
}

export type Placement =
  | { key: string; why: string }
  | { ask: "small" | "clear" | "category"; why: string };

const PLASTICS = new Set<Material>(["pet", "hdpe", "pvc", "ldpe", "pp", "ps", "other_plastic"]);
const FIBER = new Set<Material>(["paper", "paperboard", "corrugated", "molded_fiber"]);
const METALS = new Set<Material>(["aluminum", "steel"]);
// Film-like formats. A plastic label or sleeve is film; a plastic mailer is flexible.
const FLEXIBLE = new Set<Format>(["pouch", "film", "label", "shipper"]);
const CONTAINER = new Set<Format>(["jar", "bottle"]);

const decide = (why: string): Placement => ({ ask: "category", why });
const askSmall: Placement = {
  ask: "small",
  why: "Every state has a small-format category for items with two or more sides of 2 inches or less, and we haven't yet confirmed whether this one is.",
};
const askClear = (what: string): Placement => ({
  ask: "clear",
  why: `${what} is split into clear and coloured categories, and we haven't yet confirmed whether this one is clear.`,
});

export function placeComponent(state: State, material: Material, format: Format, facts: ComponentFacts): Placement {
  if (material === "other") return decide("The supplier picked \"something else\" as the material, so we pick the category by hand from their notes.");
  if (material === "laminate") {
    if (state === "CA" && format === "pouch") return { key: "P46P", why: "Laminate pouch" };
    return decide("Laminates are filed as paper or as plastic depending on what they're mostly made of. We check with the supplier and pick the category by hand.");
  }
  if (material === "ps") return decide("Polystyrene is filed as foam or as solid plastic. We check which and pick the category by hand.");
  if (format === "other") return decide("The supplier picked \"something else\" for the kind of item, so we pick the category by hand from their notes.");

  // Shipping boxes and mailers are never 2 inches on two sides; ask about everything else.
  if (format !== "shipper" && facts.small === null) return askSmall;
  const small = facts.small === true && format !== "shipper";

  if (state === "CA") return california(material, format, small, facts);
  return state === "OR" ? oregon(material, format, small, facts) : colorado(material, format, small, facts);
}

function california(m: Material, f: Format, small: boolean, facts: ComponentFacts): Placement {
  if (small) {
    if (m === "glass") return { key: "G3N", why: "Small glass" };
    if (METALS.has(m)) return { key: "M12N", why: "Small metal" };
    if (FIBER.has(m)) return { key: "PF16N", why: "Small paper or fiber" };
    if (PLASTICS.has(m)) return { key: "P47P", why: "Small plastic" };
    if (m === "wood") return { key: "WO6N", why: "Small wood" };
  }
  switch (m) {
    case "glass":
      return CONTAINER.has(f) ? { key: "G1N", why: "Glass jar or bottle" } : { key: "G2N", why: "Glass, not a jar or bottle" };
    case "aluminum":
      if (CONTAINER.has(f) || f === "tub") return { key: "M1N", why: "Aluminum container that isn't an aerosol" };
      if (f === "film" || f === "pouch") return { key: "M2N", why: "Aluminum foil" };
      if (f === "tray") return { key: "M3N", why: "Molded aluminum foil tray" };
      return { key: "M5N", why: "Aluminum, other forms" };
    case "steel":
      if (CONTAINER.has(f) || f === "tub") return { key: "M6N", why: "Steel or tinplate container that isn't an aerosol" };
      return { key: "M8N", why: "Steel or tinplate, other forms" };
    case "paper":
      return decide("California splits paper into kraft, white and other or mixed paper. Pick the one that fits.");
    case "paperboard":
      return { key: "PF10N", why: "Paperboard" };
    case "corrugated":
      return { key: "PF9N", why: "Corrugated cardboard" };
    case "molded_fiber":
      return { key: "PF14N", why: "Molded fiber" };
    case "wood":
      return decide("California splits wood into untreated and treated or painted. Pick the one that fits.");
    case "pet":
      if (FLEXIBLE.has(f)) return { key: "P5P", why: "PET film" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("PET bottles and jars") : facts.clear ? { key: "P1P", why: "Clear PET jar or bottle" } : { key: "P2P", why: "Coloured PET jar or bottle" };
      return { key: "P38P", why: "PET tub, tray, lid or other rigid container" };
    case "hdpe":
      if (FLEXIBLE.has(f)) return { key: "P10P", why: "HDPE film" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("HDPE bottles and jars") : facts.clear ? { key: "P6P", why: "Natural HDPE jar or bottle" } : { key: "P7P", why: "Coloured HDPE jar or bottle" };
      return { key: "P40P", why: "HDPE, other rigid items" };
    case "pvc":
      return FLEXIBLE.has(f) ? { key: "P12P", why: "PVC film" } : { key: "P11P", why: "Rigid PVC" };
    case "ldpe":
      if (FLEXIBLE.has(f)) {
        if (f === "pouch" || f === "shipper") return { key: "P16P", why: "LDPE bag or mailer" };
        return facts.clear === null ? askClear("LDPE film") : facts.clear ? { key: "P15P", why: "Clear LDPE film that isn't a bag" } : { key: "P16P", why: "LDPE film, not clear" };
      }
      return CONTAINER.has(f) ? { key: "P13P", why: "LDPE jar or bottle" } : { key: "P14P", why: "LDPE, other rigid items" };
    case "pp":
      if (FLEXIBLE.has(f)) {
        if (f === "pouch" || f === "shipper") return { key: "P22P", why: "Polypropylene bag or mailer" };
        return facts.clear === null ? askClear("Polypropylene film") : facts.clear ? { key: "P21P", why: "Clear polypropylene film that isn't a bag" } : { key: "P22P", why: "Polypropylene film, not clear" };
      }
      if (CONTAINER.has(f)) return { key: "P17P", why: "Polypropylene jar or bottle" };
      if (f === "tub" || f === "lid" || f === "tray") return { key: "P41P", why: "Polypropylene tub, tray or lid" };
      return { key: "P20P", why: "Polypropylene, other rigid items" };
    case "other_plastic":
      return FLEXIBLE.has(f) ? { key: "P36P", why: "Other plastic, film" } : { key: "P35P", why: "Other plastic, rigid" };
  }
  return decide("No rule covers this material yet, so we pick the category by hand.");
}

function oregon(m: Material, f: Format, small: boolean, facts: ComponentFacts): Placement {
  if (small) {
    if (METALS.has(m)) return { key: "metal-small", why: "Small metal" };
    if (FIBER.has(m)) return { key: "paper-small", why: "Small paper or fiber" };
    if (PLASTICS.has(m)) {
      if ((m === "hdpe" || m === "ldpe" || m === "pp") && f === "lid") return { key: "plastic-small-caps", why: "Small polyethylene or polypropylene cap or lid" };
      return { key: "plastic-small", why: "Small plastic" };
    }
  }
  switch (m) {
    case "glass":
      return { key: "glass-containers", why: "Glass" };
    case "aluminum":
      if (CONTAINER.has(f) || f === "tub") return { key: "aluminum-containers", why: "Aluminum container" };
      if (f === "film" || f === "pouch" || f === "tray") return { key: "aluminum-foil-molded", why: "Aluminum foil or molded foil" };
      return { key: "aluminum-other", why: "Aluminum, other forms" };
    case "steel":
      return CONTAINER.has(f) || f === "tub" ? { key: "steel-containers", why: "Steel container" } : { key: "steel-other", why: "Steel, other forms" };
    case "paper":
      return decide("Oregon splits paper into kraft paper and other paper packaging. Pick the one that fits.");
    case "paperboard":
      return { key: "paperboard", why: "Paperboard" };
    case "corrugated":
      return { key: "corrugated", why: "Corrugated cardboard" };
    case "molded_fiber":
      return decide("Oregon names molded pulp only for food serviceware. Pick that or other paper packaging.");
    case "wood":
      return { key: "wood", why: "Wood" };
    case "pet":
      if (FLEXIBLE.has(f)) return { key: "other-flexible", why: "PET film: Oregon has no PET film category" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("PET bottles and jars") : facts.clear ? { key: "pet-bottles-clear", why: "Clear PET jar or bottle" } : { key: "pet-bottles-color", why: "Coloured PET jar or bottle" };
      if (f === "tub") return { key: "pet-tubs", why: "PET tub" };
      if (f === "tray") return { key: "pet-thermoformed", why: "PET tray" };
      if (f === "lid") return { key: "pet-lids", why: "PET lid" };
      return { key: "pet-other-rigid", why: "PET, other rigid items" };
    case "hdpe":
      if (FLEXIBLE.has(f)) return { key: "pe-flexible", why: "HDPE film" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("HDPE bottles and jars") : facts.clear ? { key: "hdpe-bottles-clear", why: "Natural HDPE jar or bottle" } : { key: "hdpe-bottles-color", why: "Coloured HDPE jar or bottle" };
      if (f === "tub" || f === "tray") return { key: "hdpe-tubs", why: "HDPE tub or tray" };
      if (f === "lid") return { key: "hdpe-handles-lids", why: "HDPE lid" };
      return { key: "hdpe-other-rigid", why: "HDPE, other rigid items" };
    case "pvc":
      return FLEXIBLE.has(f) ? { key: "other-flexible", why: "PVC film" } : { key: "pvc-rigid", why: "Rigid PVC" };
    case "ldpe":
      if (FLEXIBLE.has(f)) return { key: "pe-flexible", why: "LDPE film or bag" };
      if (CONTAINER.has(f)) return { key: "ldpe-bottles", why: "LDPE jar or bottle" };
      if (f === "lid") return { key: "ldpe-lids", why: "LDPE lid" };
      return { key: "ldpe-other-rigid", why: "LDPE, other rigid items" };
    case "pp":
      if (FLEXIBLE.has(f)) return { key: "pp-flexible", why: "Polypropylene film or bag" };
      if (CONTAINER.has(f)) return { key: "pp-bottles", why: "Polypropylene jar or bottle" };
      if (f === "tub") return { key: "pp-tubs", why: "Polypropylene tub" };
      if (f === "lid") return { key: "pp-lids", why: "Polypropylene lid" };
      if (f === "tray") return { key: "pp-other-containers", why: "Polypropylene tray" };
      return { key: "pp-other-rigid", why: "Polypropylene, other rigid items" };
    case "other_plastic":
      return FLEXIBLE.has(f) ? { key: "other-flexible", why: "Other plastic, film" } : { key: "other-rigid-plastic", why: "Other plastic, rigid" };
  }
  return decide("No rule covers this material yet, so we pick the category by hand.");
}

function colorado(m: Material, f: Format, small: boolean, facts: ComponentFacts): Placement {
  if (small) {
    if (METALS.has(m)) return { key: "metal-small", why: "Small metal" };
    if (FIBER.has(m)) return { key: "paper-small", why: "Small paper or fiber" };
    if (PLASTICS.has(m)) return { key: "plastic-small", why: "Small plastic" };
  }
  switch (m) {
    case "glass":
      return { key: "glass-containers", why: "Glass" };
    case "aluminum":
      if (CONTAINER.has(f) || f === "tub") return { key: "aluminum-containers", why: "Aluminum container" };
      if (f === "film" || f === "pouch" || f === "tray") return { key: "aluminum-foil-molded", why: "Aluminum foil or molded foil" };
      return { key: "aluminum-other", why: "Aluminum, other forms" };
    case "steel":
      return CONTAINER.has(f) || f === "tub" ? { key: "steel-containers", why: "Steel container" } : { key: "steel-other", why: "Steel, other forms" };
    case "paper":
      return decide("Colorado splits paper into kraft paper and other paper packaging. Pick the one that fits.");
    case "paperboard":
      return { key: "paperboard", why: "Paperboard" };
    case "corrugated":
      return { key: "corrugated", why: "Corrugated cardboard" };
    case "molded_fiber":
      return decide("Colorado names molded pulp only for food serviceware. Pick that or other paper packaging.");
    case "wood":
      return { key: "wood", why: "Wood" };
    case "pet":
      if (FLEXIBLE.has(f)) return { key: "other-flexible", why: "PET film: Colorado has no PET film category" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("PET bottles and jars") : facts.clear ? { key: "pet-bottles-clear", why: "Clear PET jar or bottle" } : { key: "pet-bottles-color", why: "Coloured PET jar or bottle" };
      if (f === "tub" || f === "tray" || f === "lid") return facts.clear === null ? askClear("PET tubs, trays and lids") : facts.clear ? { key: "pet-containers-clear", why: "Clear PET tub, tray or lid" } : { key: "pet-containers-color", why: "Coloured PET tub, tray or lid" };
      return { key: "pet-other-rigid", why: "PET, other rigid items" };
    case "hdpe":
      if (FLEXIBLE.has(f)) return { key: "pe-flexible", why: "HDPE film" };
      if (CONTAINER.has(f)) return facts.clear === null ? askClear("HDPE bottles and jars") : facts.clear ? { key: "hdpe-bottles-clear", why: "Natural HDPE jar or bottle" } : { key: "hdpe-bottles-color", why: "Coloured HDPE jar or bottle" };
      if (f === "tub") return { key: "hdpe-tubs", why: "HDPE tub" };
      return { key: "hdpe-other-rigid", why: "HDPE, other rigid items" };
    case "pvc":
      return FLEXIBLE.has(f) ? { key: "other-flexible", why: "PVC film" } : { key: "pvc-rigid", why: "Rigid PVC" };
    case "ldpe":
      if (FLEXIBLE.has(f)) return { key: "pe-flexible", why: "LDPE film or bag" };
      return CONTAINER.has(f) ? { key: "ldpe-bottles", why: "LDPE jar or bottle" } : { key: "ldpe-other-rigid", why: "LDPE, other rigid items" };
    case "pp":
      if (FLEXIBLE.has(f)) return { key: "pp-flexible", why: "Polypropylene film or bag" };
      if (CONTAINER.has(f)) return { key: "pp-bottles", why: "Polypropylene jar or bottle" };
      if (f === "tub" || f === "lid" || f === "tray") return { key: "pp-containers", why: "Polypropylene tub, tray or lid" };
      return { key: "pp-other-rigid", why: "Polypropylene, other rigid items" };
    case "other_plastic":
      return FLEXIBLE.has(f) ? { key: "other-flexible", why: "Other plastic, film" } : { key: "other-rigid-plastic", why: "Other plastic, rigid" };
  }
  return decide("No rule covers this material yet, so we pick the category by hand.");
}
