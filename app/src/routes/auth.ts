// Sign-in, sign-out and the session cookie.
//
// The emailed link opens a page that posts the token back, rather than
// signing in on the link's own GET: mail scanners open links to check them,
// and would use up a link meant for a person.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { pool } from "../db.ts";
import type { Mailer } from "../mail/mailer.ts";
import { endSession, signInWithCode, signInWithLink, START_ANSWER, startSignIn, startSignUp } from "../auth/service.ts";
import { COOKIE, readCookie, sessionCookie } from "../auth/tokens.ts";

export interface AuthDeps {
  baseUrl: string;
  mailer: Mailer;
}

export const sessionToken = (req: FastifyRequest) => readCookie(req.headers.cookie, COOKIE);
const secure = (baseUrl: string) => baseUrl.startsWith("https:");

export function registerAuth(app: FastifyInstance, deps: AuthDeps) {
  const signedIn = (reply: FastifyReply, token: string) => {
    reply.header("set-cookie", sessionCookie(token, secure(deps.baseUrl)));
    return { ok: true };
  };

  app.post<{ Body: { email?: unknown } }>("/api/auth/start", async (req) => {
    await startSignIn(pool, req.body?.email, deps.baseUrl, deps.mailer, (m) => req.log.info(m));
    return { message: START_ANSWER };
  });

  app.post<{ Body: { brand?: unknown; name?: unknown; email?: unknown } }>("/api/auth/sign-up", async (req, reply) => {
    const r = await startSignUp(pool, req.body ?? {}, deps.baseUrl, deps.mailer, (m) => req.log.info(m));
    return r.ok ? { message: r.message } : reply.code(r.status).send({ message: r.message });
  });

  app.post<{ Body: { token?: unknown } }>("/api/auth/link", async (req, reply) => {
    const r = await signInWithLink(pool, req.body?.token, req.headers["user-agent"]);
    return r.ok ? signedIn(reply, r.sessionToken) : reply.code(400).send({ message: r.message });
  });

  app.post<{ Body: { email?: unknown; code?: unknown } }>("/api/auth/code", async (req, reply) => {
    const r = await signInWithCode(pool, req.body?.email, req.body?.code, req.headers["user-agent"]);
    return r.ok ? signedIn(reply, r.sessionToken) : reply.code(400).send({ message: r.message });
  });

  app.post("/api/auth/sign-out", async (req, reply) => {
    await endSession(pool, sessionToken(req));
    reply.header("set-cookie", sessionCookie(null, secure(deps.baseUrl)));
    return { ok: true };
  });
}

/**
 * A change sent from another site is refused. The cookie is SameSite=Lax,
 * which already keeps it off cross-site posts; this checks the Origin too,
 * for browsers that send one.
 */
export function sameOriginOnly(app: FastifyInstance, baseUrl: string) {
  const allowed = new URL(baseUrl).origin;
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    if (!req.url.startsWith("/api/auth/") && !req.url.startsWith("/api/app/")) return;
    const origin = req.headers.origin;
    if (!origin) return;
    const fromHost = req.headers.host ? `${new URL(origin).protocol}//${req.headers.host}` : null;
    if (origin !== allowed && origin !== fromHost) {
      return reply.code(403).send({ message: "This request came from another website, so we didn't act on it. Open the page from our address and try again." });
    }
  });
}
