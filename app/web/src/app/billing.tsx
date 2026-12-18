import { useState } from "react";
import { api, ApiError, day } from "./api.ts";
import { Failed, Loading, useLoad } from "./brand.tsx";

interface Billing {
  quote: { priceCents: number; depositCents: number; note: string | null } | null;
  standing: {
    priceCents: number; paidCents: number; refundedCents: number; dueCents: number; depositPaid: boolean;
    next: { kind: "deposit" | "balance"; amountCents: number } | null; openRequest: boolean;
  } | null;
  payments: {
    id: string; kind: "deposit" | "balance" | "refund"; amount_cents: number; status: "requested" | "paid" | "cancelled";
    method: string | null; reference: string | null; requested_at: string; paid_at: string | null;
  }[];
  canPay: boolean;
  canRecord: boolean;
}

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const KIND = { deposit: "Deposit", balance: "Rest of the fee", refund: "Refund" } as const;

export function BillingView({ brandId }: { brandId: string }) {
  const [data, error, reload] = useLoad<Billing>(`/api/app/brands/${brandId}/billing`);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async (path: string, body: unknown) => {
    try {
      const r = await api<{ message: string; checkout?: string }>(`/api/app/brands/${brandId}/billing${path}`, { method: "POST", body });
      // A payment provider's checkout, once there is one; manual payments stay on this page.
      if (r.checkout) { location.assign(r.checkout); return; }
      setMessage({ ok: true, text: r.message });
      reload();
    } catch (err) {
      setMessage({ ok: false, text: (err as ApiError).message });
    }
  };
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const s = data.standing;
  return (
    <>
      <h1>Billing</h1>
      {message && <p className={message.ok ? "saved" : "problems"} role="status">{message.text}</p>}
      {!s || !data.quote ? (
        <p className="lede">We haven't set a price for this brand yet. We'll be in touch with one before anything is due.</p>
      ) : (
        <>
          <p className="lede">
            {usd(s.priceCents)} to prepare the 31 May reports for California, Colorado and Oregon.
            {data.quote.depositCents > 0 && ` The ${usd(data.quote.depositCents)} deposit counts toward it, and comes back if we can't file for you.`}
          </p>
          <div className="states">
            <section><h3>Paid</h3><p className="figure">{usd(s.paidCents - s.refundedCents)}</p></section>
            <section><h3>Left to pay</h3><p className="figure">{usd(s.dueCents)}</p></section>
            <section><h3>Deposit</h3><p className="figure">{data.quote.depositCents === 0 ? "None" : s.depositPaid ? "Paid" : "Not yet"}</p></section>
          </div>
          {s.openRequest && <p>You've asked for a payment link. We'll email it to you.</p>}
          {data.canPay && s.next && (
            <p>
              <button className="primary" onClick={() => send("/request", {})}>
                Ask for a link to pay the {usd(s.next.amountCents)} {s.next.kind === "deposit" ? "deposit" : "that's left"}
              </button>
            </p>
          )}
        </>
      )}
      {data.payments.length > 0 && (
        <>
          <h2>Payments</h2>
          <table>
            <thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Status</th>{data.canRecord && <th />}</tr></thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="date">{day(p.paid_at ?? p.requested_at)}</td>
                  <td>{KIND[p.kind]}{p.method && <><br /><span className="muted">{p.method}{p.reference ? `, ${p.reference}` : ""}</span></>}</td>
                  <td className="num">{usd(p.amount_cents)}</td>
                  <td>{p.status === "paid" ? (p.kind === "refund" ? "Refunded" : "Paid") : p.status === "requested" ? "Waiting for a payment link" : "Cancelled"}</td>
                  {data.canRecord && (
                    <td>{p.status === "requested" && <button className="quiet" onClick={() => send(`/payments/${p.id}/cancel`, {})}>Cancel</button>}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {data.canRecord && <StaffBilling quote={data.quote} onSend={send} />}
    </>
  );
}

function StaffBilling({ quote, onSend }: { quote: Billing["quote"]; onSend: (path: string, body: unknown) => Promise<void> }) {
  const [price, setPrice] = useState(quote ? String(quote.priceCents / 100) : "");
  const [deposit, setDeposit] = useState(quote ? String(quote.depositCents / 100) : "500");
  const [kind, setKind] = useState("deposit");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  return (
    <>
      <h2>For our staff</h2>
      <p className="muted">
        No payment provider is connected yet. When an owner asks to pay, staff get an email: send the owner a payment link
        by hand, then record the money here when it arrives.
      </p>
      <h3>Price</h3>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); onSend("/quote", { price, deposit }); }}>
        <div className="field"><label htmlFor="q-price">Price ($)</label><input id="q-price" type="text" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div className="field"><label htmlFor="q-dep">Deposit ($)</label><input id="q-dep" type="text" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} /></div>
        <div />
        <button className="primary">Set price</button>
      </form>
      <h3 className="spaced">Record money in or out</h3>
      <form onSubmit={(e) => { e.preventDefault(); onSend("/payments", { kind, amount, method, reference }); setAmount(""); setReference(""); }}>
        <div className="inline-form">
          <div className="field">
            <label htmlFor="r-kind">What</label>
            <select id="r-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="deposit">Deposit received</option>
              <option value="balance">Rest of the fee received</option>
              <option value="refund">Refund sent</option>
            </select>
          </div>
          <div className="field"><label htmlFor="r-amount">Amount ($)</label><input id="r-amount" type="text" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className="field"><label htmlFor="r-method">How it was paid</label><input id="r-method" type="text" required value={method} onChange={(e) => setMethod(e.target.value)} /></div>
          <button className="primary">Record</button>
        </div>
        <div className="field spaced">
          <label htmlFor="r-ref">Reference <span className="hint">The payment's id or a note, so it can be found later.</span></label>
          <input id="r-ref" type="text" value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
      </form>
    </>
  );
}
