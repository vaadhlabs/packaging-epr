// Who may do what. Every route under /api/app names one of these rules, and
// the server checks it before the handler runs (routes/app.ts). The rule
// is read against the person's memberships as they stand on this request,
// so removing someone takes effect on their next click.
//
//   staff         us: every brand, and the brand list
//   owner         one brand: everything, including inviting and removing people
//   member        one brand: read it and upload sales
//   anyone else   nothing; a brand they can't see answers as if it didn't exist
//
// The brand rules: brand:read and brand:upload for any member, brand:people
// and brand:owner for owners (people management, paying), brand:staff for
// our staff only (setting a brand's price, recording money received).

export type Access = "signed-in" | "staff" | "brand:read" | "brand:upload" | "brand:people" | "brand:owner" | "brand:staff";
export type Role = "owner" | "member";

export interface Viewer {
  userId: string;
  email: string;
  name: string | null;
  isStaff: boolean;
  /** brand id to role */
  roles: Map<string, Role>;
}

export type Verdict = "allow" | "not-found" | "forbidden";

export function decide(viewer: Viewer, access: Access, brandId?: string): Verdict {
  if (access === "signed-in") return "allow";
  if (viewer.isStaff) return "allow";
  if (access === "staff") return "forbidden";
  const role = brandId ? viewer.roles.get(brandId) : undefined;
  // Not a member: the brand might as well not exist, so we don't confirm it does.
  if (!role) return "not-found";
  if (access === "brand:staff") return "forbidden";
  if (access === "brand:people" || access === "brand:owner") return role === "owner" ? "allow" : "forbidden";
  return "allow";
}

/** Roles a person may hand out in a brand. Owners can add owners; staff can add anyone. */
export function mayGrant(viewer: Viewer, brandId: string, role: Role): boolean {
  if (viewer.isStaff) return true;
  return viewer.roles.get(brandId) === "owner" && (role === "owner" || role === "member");
}
