// Talking to the server from the signed-in screens. A signed-out answer
// sends the person to the sign-in page and back here afterwards.

export const UNREACHABLE =
  "We couldn't reach our server. Check your internet connection, then try again. Nothing you entered has been lost.";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method: init?.method ?? "GET",
      headers: init?.body === undefined ? {} : { "content-type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(UNREACHABLE, 0);
  }
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith("/api/auth/")) {
    go(`/sign-in?next=${encodeURIComponent(location.pathname)}`);
    throw new ApiError(body.message ?? "You're signed out.", 401);
  }
  if (!r.ok) throw new ApiError(body.message ?? "Our server hit a problem. Try again in a minute.", r.status);
  return body as T;
}

/** Moves to another screen without reloading the page. */
export function go(path: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export interface Me {
  email: string;
  name: string | null;
  isStaff: boolean;
  brands: { id: string; name: string; role: "owner" | "member" | "staff" }[];
}

export interface FeeLine {
  sku: string;
  product: string | null;
  unitsSold: number;
  component: string;
  supplier: string;
  pounds: number;
  categoryName: string | null;
  categoryWhy: string;
  fee: number | null;
  gap: string | null;
}

export interface StateView {
  state: "CA" | "CO" | "OR";
  lines: FeeLine[];
  poundsPriced: number;
  perPoundTotal: number;
  flat: { fee: number; tons: number; tonUnit: "metric" | "short"; tier: { minTons: number; maxTons: number } } | null;
  flatNote: string | null;
  gaps: string[];
  ratesYear: number | null;
  ratesNote: string | null;
  sourceNotes: string[];
  possibleDuplicates: string[];
}

export interface EstimateView {
  dataYear: number;
  programYear: number;
  asOf: string;
  waitingOn: string[];
  salesNotes: string[];
  states: StateView[];
}

export const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const num = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d });
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
export const STATE_NAMES = { CA: "California", CO: "Colorado", OR: "Oregon" } as const;
