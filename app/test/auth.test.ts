import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { decide, mayGrant, type Access, type Viewer } from "../src/auth/policy.ts";
import { APP_ROUTES } from "../src/routes/app.ts";
import { hash, newCode, newToken, normaliseCode, normaliseEmail, readCookie, sameHash, sessionCookie } from "../src/auth/tokens.ts";
import { sendSmtp } from "../src/mail/mailer.ts";
import { inviteEmail, signInEmail } from "../src/mail/messages.ts";

const B1 = "11111111-1111-1111-1111-111111111111";
const B2 = "22222222-2222-2222-2222-222222222222";
const viewer = (over: Partial<Viewer>): Viewer => ({ userId: "u", email: "a@b.co", name: null, isStaff: false, roles: new Map(), ...over });
const staff = viewer({ isStaff: true });
const owner = viewer({ roles: new Map([[B1, "owner"]]) });
const member = viewer({ roles: new Map([[B1, "member"]]) });
const stranger = viewer({});

test("who may do what, for every rule", () => {
  const table: [Access, Viewer, string | undefined, string][] = [
    ["signed-in", stranger, undefined, "allow"],
    ["staff", staff, undefined, "allow"],
    ["staff", owner, undefined, "forbidden"],
    ["staff", member, undefined, "forbidden"],
    ["brand:read", staff, B1, "allow"],
    ["brand:read", owner, B1, "allow"],
    ["brand:read", member, B1, "allow"],
    ["brand:read", stranger, B1, "not-found"],
    ["brand:read", owner, B2, "not-found"],
    ["brand:upload", member, B1, "allow"],
    ["brand:upload", member, B2, "not-found"],
    ["brand:people", staff, B1, "allow"],
    ["brand:people", owner, B1, "allow"],
    ["brand:people", member, B1, "forbidden"],
    ["brand:people", owner, B2, "not-found"],
    ["brand:owner", owner, B1, "allow"],
    ["brand:owner", member, B1, "forbidden"],
    ["brand:owner", staff, B2, "allow"],
    ["brand:staff", staff, B1, "allow"],
    ["brand:staff", owner, B1, "forbidden"],
    ["brand:staff", stranger, B1, "not-found"],
  ];
  for (const [access, v, brand, want] of table) assert.equal(decide(v, access, brand), want, `${access} ${brand} staff=${v.isStaff} roles=${[...v.roles]}`);
});

test("removing a membership removes access on the next request: the rule reads roles, nothing cached", () => {
  const v = viewer({ roles: new Map([[B1, "member"]]) });
  assert.equal(decide(v, "brand:read", B1), "allow");
  v.roles.delete(B1);
  assert.equal(decide(v, "brand:read", B1), "not-found");
});

test("owners can make owners and members of their own brand only", () => {
  assert.equal(mayGrant(owner, B1, "owner"), true);
  assert.equal(mayGrant(owner, B2, "member"), false);
  assert.equal(mayGrant(member, B1, "member"), false);
  assert.equal(mayGrant(staff, B2, "owner"), true);
});

test("every signed-in route names its rule, and a route about a brand checks the brand", () => {
  assert.ok(APP_ROUTES.length >= 10);
  for (const r of APP_ROUTES) {
    assert.ok(r.url.startsWith("/api/app/"), r.url);
    assert.ok(["signed-in", "staff", "brand:read", "brand:upload", "brand:people", "brand:owner", "brand:staff"].includes(r.access), r.url);
    const aboutBrand = r.url.includes(":brandId");
    assert.equal(aboutBrand, r.access.startsWith("brand:"), `${r.method} ${r.url} has access ${r.access}`);
    if (r.method !== "GET") assert.notEqual(r.access, "brand:read", `${r.method} ${r.url} changes something, so read access isn't enough`);
  }
  const people = APP_ROUTES.filter((r) => r.url.includes("/people") && r.method !== "GET");
  assert.ok(people.length >= 2 && people.every((r) => r.access === "brand:people"));
});

test("tokens are random and stored only as hashes", () => {
  const [a, b] = [newToken(), newToken()];
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
  assert.match(hash(a), /^[0-9a-f]{64}$/);
  assert.ok(sameHash(hash(a), hash(a)));
  assert.ok(!sameHash(hash(a), hash(b)));
  for (let i = 0; i < 200; i++) assert.match(newCode(), /^\d{6}$/);
});

test("what a person types is tidied before it's checked", () => {
  assert.equal(normaliseEmail("  Dana@QuillCreek.Example "), "dana@quillcreek.example");
  assert.equal(normaliseEmail("not an email"), null);
  assert.equal(normaliseEmail(42), null);
  assert.equal(normaliseCode("123 456"), "123456");
  assert.equal(normaliseCode("123-456"), "123456");
  assert.equal(normaliseCode("12345"), null);
});

test("the session cookie can't be read by scripts or sent from other sites", () => {
  const c = sessionCookie("abc", true);
  for (const part of ["session=abc", "HttpOnly", "SameSite=Lax", "Secure", "Path=/"]) assert.ok(c.includes(part), part);
  assert.ok(!sessionCookie("abc", false).includes("Secure"));
  assert.match(sessionCookie(null, false), /^session=; Max-Age=0/);
  assert.equal(readCookie("a=1; session=x%2By; b=2", "session"), "x+y");
  assert.equal(readCookie(undefined, "session"), null);
});

test("the emails say what to do and carry the link and code", () => {
  const e = signInEmail("dana@quillcreek.example", "http://localhost:3000/sign-in/link?t=abc", "042917");
  assert.match(e.subject, /042917/);
  assert.match(e.text, /sign-in\/link\?t=abc/);
  assert.match(e.text, /15 minutes/);
  const i = inviteEmail("sam@quillcreek.example", "Dana Ortiz", "Quill Creek Provisions", "member", "http://localhost:3000/sign-in");
  assert.equal(i.subject, "Dana Ortiz added you to the packaging filings for Quill Creek Provisions");
  assert.match(i.text, /no password/);
});

test("the SMTP client delivers to a plain mail server, escaping lines that start with a dot", async () => {
  const received: string[] = [];
  const server = createServer((sock) => {
    let data = false;
    let buf = "";
    sock.write("220 test ready\r\n");
    sock.on("data", (chunk) => {
      buf += chunk.toString();
      if (data) {
        if (!buf.endsWith("\r\n.\r\n")) return;
        received.push(buf);
        buf = "";
        data = false;
        sock.write("250 queued\r\n");
        return;
      }
      for (const line of buf.split("\r\n").slice(0, -1)) {
        received.push(line);
        if (line.startsWith("EHLO")) sock.write("250-test\r\n250 OK\r\n");
        else if (line === "DATA") { data = true; sock.write("354 go ahead\r\n"); }
        else if (line === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
        else sock.write("250 OK\r\n");
      }
      if (!data) buf = buf.slice(buf.lastIndexOf("\r\n") + 2);
      else buf = "";
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await sendSmtp("127.0.0.1", port, "Packaging filings <filings@localhost>", { to: "dana@quillcreek.example", subject: "Hi from Brand\r\nBcc: x@evil.example", text: "line one\n.starts with a dot", replyTo: "sam@quillcreek.example" });
  server.close();
  assert.ok(received.includes("MAIL FROM:<filings@localhost>"));
  assert.ok(received.includes("RCPT TO:<dana@quillcreek.example>"));
  const message = received.find((r) => r.includes("Subject: Hi"))!;
  assert.match(message, /\r\n\.\.starts with a dot\r\n/);
  assert.match(message, /\r\nSubject: Hi from Brand Bcc: x@evil\.example\r\n/, "a line break in a header can't start a new one");
  assert.match(message, /\r\nReply-To: sam@quillcreek\.example\r\n/);
  assert.ok(received.includes("QUIT"));
});

test("the SMTP client gives up with a reason when the server refuses", async () => {
  const server = createServer((sock) => { sock.write("554 no thanks\r\n"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await assert.rejects(sendSmtp("127.0.0.1", port, "x@y.z", { to: "a@b.co", subject: "s", text: "t" }), /refused the message: 554/);
  server.close();
});
