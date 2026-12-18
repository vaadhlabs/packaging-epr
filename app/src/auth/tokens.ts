// The small pieces of sign-in that need no database: random tokens, their
// hashes, six-digit codes, and the session cookie.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const SIGN_IN_MINUTES = 15;
export const MAX_CODE_ATTEMPTS = 5;
/** How many sign-in emails one address can ask for in SIGN_IN_MINUTES. */
export const MAX_SIGN_IN_EMAILS = 5;
export const SESSION_DAYS = 30;
export const COOKIE = "session";

export const newToken = () => randomBytes(32).toString("base64url");
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export function sameHash(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a, "hex"), Buffer.from(b, "hex")];
  return x.length === y.length && timingSafeEqual(x, y);
}

export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254 ? v : null;
}

/** The six digits, with any spaces or dashes a person typed taken out. */
export function normaliseCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(v) ? v : null;
}

export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
  }
  return null;
}

/** The session cookie: not readable by page scripts, sent only to this site, Secure when served over https. */
export function sessionCookie(token: string | null, secure: boolean): string {
  const attrs = ["Path=/", "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])];
  return token === null
    ? [`${COOKIE}=`, "Max-Age=0", ...attrs].join("; ")
    : [`${COOKIE}=${encodeURIComponent(token)}`, `Max-Age=${SESSION_DAYS * 86_400}`, ...attrs].join("; ");
}
