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

export function signUpEmail(to: string, brand: string, link: string, code: string): Email {
  return {
    to,
    subject: `Your code to set up ${brand} is ${code}`,
    text: [
      `Open this link to finish setting up the packaging filings for ${brand}:`,
      "",
      link,
      "",
      `Or type this code on the page you signed up on: ${code}`,
      "",
      `Both work once, for the next ${SIGN_IN_MINUTES} minutes. If you didn't ask for this, ignore this email: nothing is set up until the link or code is used.`,
    ].join("\n"),
  };
}

/** To a supplier, on a brand's behalf. Replies go to the person at the brand who asked. */
export function specRequestEmail(to: string, brand: string, asker: { name: string | null; email: string } | null, items: string[], note: string | null, link: string): Email {
  const who = asker ? `${asker.name ?? asker.email} at ${brand}` : brand;
  return {
    to,
    replyTo: asker?.email,
    subject: `${brand} needs the weight and material of packaging it buys from you`,
    text: [
      `${who} asked us to get these details from you. California, Colorado and Oregon charge brands a fee on the packaging they sell into those states, worked out from each item's weight and material. ${brand} buys these from you:`,
      "",
      ...items.map((i) => `- ${i}`),
      ...(note ? ["", note] : []),
      "",
      `Enter the weight and material of each one here. It takes a few minutes and you don't need an account:`,
      "",
      link,
      "",
      `For each item you choose whether only ${brand} may use your figures, or any brand that buys the same item from you. Questions about the items themselves: reply to this email and it goes to ${asker ? asker.name ?? asker.email : brand}.`,
    ].join("\n"),
  };
}

/** To the person who asked a supplier for specs (or the brand's owners): the answer is in, and the next step is theirs. */
export function specsArrivedEmail(to: string, brand: string, supplier: string, items: string[], packagingUrl: string): Email {
  return {
    to,
    subject: `${supplier} sent the packaging details for ${brand}`,
    text: [
      `${supplier} filled in the weight and material of:`,
      "",
      ...items.map((i) => `- ${i}`),
      "",
      `Say which of your products each one goes on, on the Packaging tab, and they'll count in the estimate: ${packagingUrl}`,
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

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const what = (kind: "deposit" | "balance") => (kind === "deposit" ? "deposit" : "rest of the fee");

/** To our staff: an owner wants to pay, and there's no payment provider, so someone sends a link by hand. */
export function paymentRequestedToStaff(to: string, who: string, whoEmail: string, brand: string, kind: "deposit" | "balance", cents: number, billingUrl: string): Email {
  return {
    to,
    subject: `${brand} wants to pay the ${money(cents)} ${what(kind)}`,
    text: [
      `${who} asked to pay ${brand}'s ${money(cents)} ${what(kind)}. Send a payment link to ${whoEmail}.`,
      "",
      `When the money arrives, record it on the brand's Billing tab: ${billingUrl}`,
    ].join("\n"),
  };
}

export function paymentRequestedToOwner(to: string, brand: string, kind: "deposit" | "balance", cents: number): Email {
  return {
    to,
    subject: `Paying the ${money(cents)} ${what(kind)} for ${brand}`,
    text: `Thanks. We'll email you a link to pay the ${money(cents)} ${what(kind)} for ${brand}. Once it's paid, the Billing tab shows it.`,
  };
}

export function paymentReceived(to: string, brand: string, kind: "deposit" | "balance" | "refund", cents: number, dueCents: number): Email {
  if (kind === "refund") {
    return { to, subject: `We've refunded ${money(cents)} to ${brand}`, text: `We've sent ${brand} a refund of ${money(cents)}. The Billing tab shows the details.` };
  }
  return {
    to,
    subject: `Received: ${money(cents)} from ${brand}`,
    text: dueCents > 0
      ? `We've received ${money(cents)} for ${brand}'s packaging filings. ${money(dueCents)} is left to pay; the Billing tab shows the details.`
      : `We've received ${money(cents)} for ${brand}'s packaging filings, and the fee is paid in full. Thank you.`,
  };
}
