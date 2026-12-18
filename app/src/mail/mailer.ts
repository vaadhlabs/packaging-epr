// Sends email. Every sender is a Mailer, and mailerFromEnv picks one:
//   MAIL_SMTP=host:port   plain SMTP. docker compose points it at the mail
//                         catcher (mailpit:1025), read at http://localhost:8025;
//                         nothing leaves the machine.
//   neither               the email is written to the server log.
//
// The SMTP client below speaks just enough of the protocol for a local
// catcher: no TLS, no login. A real provider will want both, or an HTTP API.
// When one is chosen, write it as one more Mailer (send() posts to its API)
// and pick it in mailerFromEnv; nothing else changes.
import { connect } from "node:net";

export interface Email {
  to: string;
  subject: string;
  text: string;
  /** Where replies go, when that isn't us: a supplier answering a brand's request replies to the person who asked. */
  replyTo?: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

export const FROM = process.env.MAIL_FROM ?? "Packaging filings <filings@localhost>";

export const logMailer = (log: (msg: string) => void): Mailer => ({
  send: async (e) => log(`mail (not sent, no MAIL_SMTP): to ${e.to}, "${e.subject}"\n${e.text}`),
});

export const smtpMailer = (host: string, port: number, from = FROM): Mailer => ({ send: (e) => sendSmtp(host, port, from, e) });

export function mailerFromEnv(log: (msg: string) => void): Mailer {
  const smtp = process.env.MAIL_SMTP;
  if (!smtp) return logMailer(log);
  const [host, port] = smtp.split(":");
  return smtpMailer(host, Number(port || 25));
}

/** RFC 5321, plain: greeting, EHLO, MAIL, RCPT, DATA, QUIT. Each reply must be 2xx or 3xx. */
export function sendSmtp(host: string, port: number, from: string, email: Email, timeoutMs = 10_000): Promise<void> {
  const address = (s: string) => /<([^>]+)>/.exec(s)?.[1] ?? s;
  // Header values carry names people typed (a brand, a supplier). A line
  // break in one would start a header of its own, so none survive.
  const one = (s: string) => s.replace(/[\r\n]+/g, " ");
  const body = [
    `From: ${one(from)}`,
    `To: ${one(email.to)}`,
    ...(email.replyTo ? [`Reply-To: ${one(email.replyTo)}`] : []),
    `Subject: ${one(email.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    // A line that is just "." ends the message, so lines starting with one get a second.
    ...email.text.split(/\r?\n/).map((l) => (l.startsWith(".") ? `.${l}` : l)),
  ].join("\r\n");
  const steps = ["EHLO localhost", `MAIL FROM:<${address(from)}>`, `RCPT TO:<${one(address(email.to))}>`, "DATA", `${body}\r\n.`, "QUIT"];

  return new Promise((resolve, reject) => {
    const socket = connect(port, host);
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error(`The mail server at ${host}:${port} didn't answer in time.`)));
    let buffer = "";
    let step = -1; // -1 waits for the greeting
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      // A reply is complete at a line "NNN text"; "NNN-text" lines continue it.
      const lines = buffer.split("\r\n");
      const last = lines.slice(0, -1).reverse().find((l) => /^\d{3}[ -]/.test(l));
      if (!last || last[3] !== " ") return;
      buffer = "";
      if (!/^[23]/.test(last)) {
        socket.destroy(new Error(`The mail server refused the message: ${last}`));
        return;
      }
      step++;
      if (step < steps.length) socket.write(`${steps[step]}\r\n`);
      else socket.end();
    });
    socket.on("end", () => (step >= steps.length - 1 ? resolve() : reject(new Error("The mail server closed the connection early."))));
    socket.on("error", reject);
  });
}
