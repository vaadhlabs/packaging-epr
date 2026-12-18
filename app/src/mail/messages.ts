// The emails people get from us. Kept together so they read alike.
import type { Email } from "./mailer.ts";
import { SIGN_IN_MINUTES } from "../auth/tokens.ts";

export function signInEmail(to: string, link: string, code: string): Email {
  return {
    to,
    subject: `Your sign-in code is ${code}`,
    text: [
      "Open this link to sign in to your packaging filings:",
      "",
      link,
      "",
      `Or type this code on the sign-in page: ${code}`,
      "",
      `Both work once, for the next ${SIGN_IN_MINUTES} minutes. If you didn't ask to sign in, ignore this email: nobody can get in without it.`,
    ].join("\n"),
  };
}

export function inviteEmail(to: string, inviter: string, brand: string, role: "owner" | "member", signInUrl: string): Email {
  const can = role === "owner"
    ? "You'll see what each state's packaging fee is likely to be, upload sales files, and add or remove the people who can see it."
    : "You'll see what each state's packaging fee is likely to be, and can upload sales files.";
  return {
    to,
    subject: `${inviter} added you to the packaging filings for ${brand}`,
    text: [
      `${inviter} added you to the packaging filings for ${brand}. ${can}`,
      "",
      `To sign in, go to ${signInUrl} and enter this email address. We'll send you a link and a code; there's no password to set.`,
    ].join("\n"),
  };
}

export function alertDigest(to: string, alerts: { brand: string; message: string }[], appUrl: string): Email {
  const brands = [...new Set(alerts.map((a) => a.brand))];
  const subject = brands.length === 1
    ? `${alerts.length === 1 ? "1 thing needs" : `${alerts.length} things need`} attention for ${brands[0]}`
    : `${alerts.length} things need attention across ${brands.length} brands`;
  const body: string[] = [];
  for (const b of brands) {
    if (brands.length > 1) body.push(b, "");
    for (const a of alerts.filter((x) => x.brand === b)) body.push(`- ${a.message}`);
    body.push("");
  }
  return {
    to,
    subject,
    text: [...body, `Each one closes by itself once it's dealt with. See them all at ${appUrl}.`].join("\n"),
  };
}
