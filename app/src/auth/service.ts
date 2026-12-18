// Signing in and out, against the database.
//
// Only people we've added can sign in: staff (npm run staff), anyone a
// brand's owner or our staff invited, and anyone who set up a brand of their
// own at /start. Asking with any other address gets the same answer as a
// real one, so the sign-in page can't be used to find out who has an account.
import type pg from "pg";
import type { Mailer } from "../mail/mailer.ts";
import { signInEmail, signUpEmail } from "../mail/messages.ts";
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
  await sendToken(db, user.id, email, baseUrl, mailer, log, null);
}

/** Emails a link and a code, unless this address has had too many in the last 15 minutes. */
async function sendToken(db: Db, userId: string, email: string, baseUrl: string, mailer: Mailer, log: (m: string) => void, signUpBrand: string | null): Promise<boolean> {
  const recent = await db.query(
    "select count(*)::int as n from sign_in_tokens where user_id = $1 and created_at > now() - make_interval(mins => $2)",
    [userId, SIGN_IN_MINUTES],
  );
  if (recent.rows[0].n >= MAX_SIGN_IN_EMAILS) {
    log(`sign-in email limit reached for user ${userId}`);
    return false;
  }
  const [link, code] = [newToken(), newCode()];
  await db.query(
    `insert into sign_in_tokens (user_id, link_hash, code_hash, expires_at, sign_up_brand)
     values ($1, $2, $3, now() + make_interval(mins => $4), $5)`,
    [userId, hash(link), hash(`${userId}:${code}`), SIGN_IN_MINUTES, signUpBrand],
  );
  const url = `${baseUrl}/sign-in/link?t=${encodeURIComponent(link)}`;
  await mailer.send(signUpBrand ? signUpEmail(email, signUpBrand, url, code) : signInEmail(email, url, code));
  return true;
}

export type SignUpResult = { ok: true; message: string } | { ok: false; status: 400 | 409; message: string };

/**
 * Starts setting up a new brand. Nothing is made yet but the person's row:
 * the brand and their ownership come when they use the link or code
 * (finishSignUp), which proves the address is theirs.
 */
export async function startSignUp(
  db: Db, input: { brand?: unknown; name?: unknown; email?: unknown }, baseUrl: string, mailer: Mailer, log: (m: string) => void,
): Promise<SignUpResult> {
  const brand = typeof input.brand === "string" ? input.brand.trim().replace(/\s+/g, " ") : "";
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
  const email = normaliseEmail(input.email);
  if (!brand || brand.length > 120) return { ok: false, status: 400, message: "Give your brand's name as it trades, in 120 characters or fewer." };
  if (!email) return { ok: false, status: 400, message: "Enter the email address you'll sign in with." };
  if ((await db.query("select 1 from brands where lower(name) = lower($1)", [brand])).rowCount) {
    return { ok: false, status: 409, message: `${brand} already has an account with us. Ask one of its owners to add you from the People tab, or reply to any email from us.` };
  }
  const user = (await db.query(
    "insert into users (email, name) values ($1, $2) on conflict (email) do update set name = coalesce(users.name, excluded.name) returning id",
    [email, name || null],
  )).rows[0];
  const sent = await sendToken(db, user.id, email, baseUrl, mailer, log, brand);
  return sent
    ? { ok: true, message: `We've sent a link and a code to ${email}. Use either within 15 minutes to finish setting up ${brand}.` }
    : { ok: false, status: 400, message: `We've already sent ${email} several emails in the last 15 minutes. Use the newest one, or try again in 15 minutes.` };
}

/** Makes the brand a sign-up asked for, with the person as its owner, once their address is proven. */
async function finishSignUp(db: Db, userId: string, brand: string | null): Promise<void> {
  if (!brand) return;
  const made = (await db.query("insert into brands (name) values ($1) on conflict (name) do nothing returning id", [brand])).rows[0];
  // Someone else took the name while this email sat unopened. They sign in
  // without a brand, and the home page tells them how to start again.
  if (!made) return;
  const u = (await db.query("update brands set contact_email = users.email, contact_name = users.name from users where brands.id = $1 and users.id = $2 returning users.email", [made.id, userId])).rows[0];
  await db.query("insert into memberships (user_id, brand_id, role) values ($1, $2, 'owner')", [userId, made.id]);
  await record(db, { userId, label: u.email }, { action: "brand_signed_up", brandId: made.id, summary: `${u.email} set up ${brand} and is its owner` });
}

export type SignInResult = { ok: true; sessionToken: string } | { ok: false; message: string };

const LINK_DEAD = "This sign-in link has expired or was already used. Enter your email below and we'll send a new one.";

export async function signInWithLink(db: Db, rawToken: unknown, userAgent: string | undefined): Promise<SignInResult> {
  if (typeof rawToken !== "string" || rawToken.length < 20 || rawToken.length > 100) return { ok: false, message: LINK_DEAD };
  const t = (await db.query(
    `update sign_in_tokens set used_at = now()
      where link_hash = $1 and used_at is null and expires_at > now() and attempts < $2
      returning user_id, sign_up_brand`,
    [hash(rawToken), MAX_CODE_ATTEMPTS],
  )).rows[0];
  if (!t) return { ok: false, message: LINK_DEAD };
  await finishSignUp(db, t.user_id, t.sign_up_brand);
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
    "select id, code_hash, attempts, sign_up_brand from sign_in_tokens where user_id = $1 and used_at is null and expires_at > now() and attempts < $2",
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
  await finishSignUp(db, user.id, hit.sign_up_brand);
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
