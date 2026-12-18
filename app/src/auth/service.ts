// Signing in and out, against the database.
//
// Only people we've added can sign in: staff (npm run staff) and anyone a
// brand's owner or our staff invited. Asking with any other address gets
// the same answer as a real one, so the sign-in page can't be used to find
// out who has an account.
import type pg from "pg";
import type { Mailer } from "../mail/mailer.ts";
import { signInEmail } from "../mail/messages.ts";
import type { Role, Viewer } from "./policy.ts";
import { record } from "../audit.ts";
import {
  hash, MAX_CODE_ATTEMPTS, MAX_SIGN_IN_EMAILS, newCode, newToken, normaliseCode, normaliseEmail, sameHash,
  SESSION_DAYS, SIGN_IN_MINUTES,
} from "./tokens.ts";

type Db = pg.Pool | pg.PoolClient;

export const START_ANSWER =
  "If that address can sign in here, we've sent it a link and a code. They work for 15 minutes. Nothing arriving? Check spam, then ask the person who invited you to check the address they used.";

/** Sends a sign-in email if the address belongs to someone, and says nothing either way. */
export async function startSignIn(db: Db, rawEmail: unknown, baseUrl: string, mailer: Mailer, log: (m: string) => void): Promise<void> {
  const email = normaliseEmail(rawEmail);
  if (!email) return;
  const user = (await db.query("select id from users where email = $1", [email])).rows[0];
  if (!user) {
    log(`sign-in asked for an address with no account`);
    return;
  }
  const recent = await db.query(
    "select count(*)::int as n from sign_in_tokens where user_id = $1 and created_at > now() - make_interval(mins => $2)",
    [user.id, SIGN_IN_MINUTES],
  );
  if (recent.rows[0].n >= MAX_SIGN_IN_EMAILS) {
    log(`sign-in email limit reached for user ${user.id}`);
    return;
  }
  const [link, code] = [newToken(), newCode()];
  await db.query(
    `insert into sign_in_tokens (user_id, link_hash, code_hash, expires_at)
     values ($1, $2, $3, now() + make_interval(mins => $4))`,
    [user.id, hash(link), hash(`${user.id}:${code}`), SIGN_IN_MINUTES],
  );
  await mailer.send(signInEmail(email, `${baseUrl}/sign-in/link?t=${encodeURIComponent(link)}`, code));
}

export type SignInResult = { ok: true; sessionToken: string } | { ok: false; message: string };

const LINK_DEAD = "This sign-in link has expired or was already used. Enter your email below and we'll send a new one.";

export async function signInWithLink(db: Db, rawToken: unknown, userAgent: string | undefined): Promise<SignInResult> {
  if (typeof rawToken !== "string" || rawToken.length < 20 || rawToken.length > 100) return { ok: false, message: LINK_DEAD };
  const t = (await db.query(
    `update sign_in_tokens set used_at = now()
      where link_hash = $1 and used_at is null and expires_at > now() and attempts < $2
      returning user_id`,
    [hash(rawToken), MAX_CODE_ATTEMPTS],
  )).rows[0];
  if (!t) return { ok: false, message: LINK_DEAD };
  return { ok: true, sessionToken: await openSession(db, t.user_id, userAgent) };
}

export async function signInWithCode(db: Db, rawEmail: unknown, rawCode: unknown, userAgent: string | undefined): Promise<SignInResult> {
  const email = normaliseEmail(rawEmail);
  const code = normaliseCode(rawCode);
  if (!email) return { ok: false, message: "Enter the email address you asked for the code with." };
  if (!code) return { ok: false, message: "The code is six digits, in the email we just sent." };
  const generic = { ok: false as const, message: "That code doesn't match, or it has expired. Check it against the latest email from us, or ask for a new one." };
  const user = (await db.query("select id from users where email = $1", [email])).rows[0];
  if (!user) return generic;
  const live = (await db.query(
    "select id, code_hash, attempts from sign_in_tokens where user_id = $1 and used_at is null and expires_at > now() and attempts < $2",
    [user.id, MAX_CODE_ATTEMPTS],
  )).rows;
  const hit = live.find((t) => sameHash(t.code_hash, hash(`${user.id}:${code}`)));
  if (!hit) {
    if (live.length) await db.query("update sign_in_tokens set attempts = attempts + 1 where id = any($1)", [live.map((t) => t.id)]);
    const left = Math.max(0, ...live.map((t) => MAX_CODE_ATTEMPTS - t.attempts - 1));
    if (live.length && left === 0) {
      await record(db, { userId: user.id, label: email }, { action: "sign_in_code_locked", summary: `Five wrong codes for ${email}, so that email's code stopped working` });
      return { ok: false, message: "Too many wrong codes, so that email's code has stopped working. Ask for a new one below." };
    }
    return generic;
  }
  const used = await db.query("update sign_in_tokens set used_at = now() where id = $1 and used_at is null", [hit.id]);
  if (!used.rowCount) return generic;
  return { ok: true, sessionToken: await openSession(db, user.id, userAgent) };
}

async function openSession(db: Db, userId: string, userAgent: string | undefined): Promise<string> {
  const token = newToken();
  await db.query(
    `insert into sessions (user_id, token_hash, expires_at, user_agent) values ($1, $2, now() + make_interval(days => $3), $4)`,
    [userId, hash(token), SESSION_DAYS, userAgent?.slice(0, 300) ?? null],
  );
  const u = (await db.query("update users set last_sign_in_at = now() where id = $1 returning email", [userId])).rows[0];
  await record(db, { userId, label: u.email }, { action: "signed_in", summary: `${u.email} signed in` });
  return token;
}

/** The person behind a session cookie, with their brands as they stand right now. */
export async function viewerFor(db: Db, sessionToken: string | null): Promise<Viewer | null> {
  if (!sessionToken) return null;
  const s = (await db.query(
    `select s.id, s.last_seen_at, u.id as user_id, u.email, u.name, u.is_staff
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.ended_at is null and s.expires_at > now()`,
    [hash(sessionToken)],
  )).rows[0];
  if (!s) return null;
  if (Date.now() - new Date(s.last_seen_at).getTime() > 5 * 60_000) {
    await db.query("update sessions set last_seen_at = now() where id = $1", [s.id]);
  }
  const roles = new Map<string, Role>(
    (await db.query("select brand_id, role from memberships where user_id = $1", [s.user_id])).rows.map((r) => [r.brand_id, r.role]),
  );
  return { userId: s.user_id, email: s.email, name: s.name, isStaff: s.is_staff, roles };
}

export async function endSession(db: Db, sessionToken: string | null): Promise<void> {
  if (!sessionToken) return;
  const ended = (await db.query(
    `update sessions s set ended_at = now() from users u
      where s.token_hash = $1 and s.ended_at is null and u.id = s.user_id returning u.id, u.email`,
    [hash(sessionToken)],
  )).rows[0];
  if (ended) await record(db, { userId: ended.id, label: ended.email }, { action: "signed_out", summary: `${ended.email} signed out` });
}
