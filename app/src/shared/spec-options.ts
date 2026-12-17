// The choices on the supplier spec form. The server validates against the same
// lists, so a value the form can't produce is refused.
// Materials are the families a supplier already knows. Mapping them to each
// state's own category list happens when we prepare a filing, not here.

export const MATERIALS = [
  ["glass", "Glass"],
  ["pet", "PET plastic (#1)"],
  ["hdpe", "HDPE plastic (#2)"],
  ["pvc", "PVC plastic (#3)"],
  ["ldpe", "LDPE plastic (#4), including most film"],
  ["pp", "Polypropylene (#5)"],
  ["ps", "Polystyrene (#6)"],
  ["other_plastic", "Other plastic (#7)"],
  ["aluminum", "Aluminum"],
  ["steel", "Steel or tinplate"],
  ["paper", "Paper"],
  ["paperboard", "Paperboard or carton board"],
  ["corrugated", "Corrugated cardboard"],
  ["molded_fiber", "Molded fiber"],
  ["laminate", "Layers of different materials bonded together"],
  ["wood", "Wood"],
  ["other", "Something else (say what in the notes)"],
] as const;

export const FORMATS = [
  ["jar", "Jar"],
  ["bottle", "Bottle"],
  ["pouch", "Pouch or bag"],
  ["tub", "Tub or cup"],
  ["lid", "Lid, cap or closure"],
  ["label", "Label or sleeve"],
  ["carton", "Carton or box"],
  ["tray", "Tray or insert"],
  ["film", "Film or wrap"],
  ["shipper", "Shipping box or mailer"],
  ["other", "Something else"],
] as const;

export const SHARE_SCOPES = ["requesting_brand", "any_buyer"] as const;

export type Material = (typeof MATERIALS)[number][0];
export type Format = (typeof FORMATS)[number][0];
export type ShareScope = (typeof SHARE_SCOPES)[number];

export interface ComponentInput {
  stockItem: string;
  supplierCode: string;
  format: Format;
  material: Material;
  weightGrams: number;
  recycledPct: number;
  notes: string;
  shareScope: ShareScope;
}

export interface SpecSubmission {
  name: string;
  email: string;
  components: ComponentInput[];
}

export interface SpecRequestView {
  brand: string;
  supplier: string;
  items: string[];
  note: string | null;
  sentAt: string;
  answeredAt: string | null;
  components: (ComponentInput & { submittedAt: string; submittedBy: string })[];
}

const keyed = (list: readonly (readonly [string, string])[], v: unknown) => list.some(([k]) => k === v);

/** Returns the reasons a submission can't be saved, in words for the supplier. */
export function problemsWith(s: SpecSubmission): string[] {
  const out: string[] = [];
  if (!s.name?.trim()) out.push("Add your name, so the brand knows who confirmed these figures.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email?.trim() ?? ""))
    out.push("Add an email address we can reach you at if a figure needs checking.");
  if (!Array.isArray(s.components) || s.components.length === 0) out.push("Add at least one item.");
  (s.components ?? []).forEach((c, i) => {
    const n = `Item ${i + 1}`;
    if (!c.stockItem?.trim()) out.push(`${n}: say what the item is, the way your catalogue names it.`);
    if (!keyed(FORMATS, c.format)) out.push(`${n}: pick what kind of item it is.`);
    if (!keyed(MATERIALS, c.material)) out.push(`${n}: pick the material.`);
    if (!(typeof c.weightGrams === "number" && c.weightGrams > 0 && c.weightGrams < 100000))
      out.push(`${n}: enter the empty weight of one unit in grams, more than zero.`);
    if (!(typeof c.recycledPct === "number" && c.recycledPct >= 0 && c.recycledPct <= 100))
      out.push(`${n}: recycled content is a percentage from 0 to 100. Enter 0 if there is none.`);
    if (!(SHARE_SCOPES as readonly string[]).includes(c.shareScope)) out.push(`${n}: choose who may use these figures.`);
  });
  return out;
}
