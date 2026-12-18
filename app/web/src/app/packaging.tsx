// The Packaging tab: the brand's products, what it has asked its suppliers,
// the specs they sent, and which product uses which. Anyone in the brand can
// change it; every change is on the Activity tab.
import { useState } from "react";
import { api, ApiError, day } from "./api.ts";
import { Failed, Loading, useLoad } from "./brand.tsx";

interface Packaging {
  skus: { code: string; name: string; components: { item: string; supplier: string; material: string; kind: string; grams: number; perSku: number }[] }[];
  waiting: { id: string; supplier: string; email: string | null; items: string[]; sent_at: string; emailed_at: string | null; overdue: boolean; link: string }[];
  unlisted: { code: string; units: number; name: string | null }[];
  specs: {
    id: string; supplier: string; item: string; supplierCode: string | null; material: string; kind: string; grams: number;
    sharedFromAnotherBrand: boolean; submittedAt: string; on: { code: string; units: number }[];
  }[];
}

type Say = (ok: boolean, text: string) => void;

export function PackagingView({ brandId }: { brandId: string }) {
  const [data, error, reload] = useLoad<Packaging>(`/api/app/brands/${brandId}/packaging`);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const base = `/api/app/brands/${brandId}`;
  const say: Say = (ok, text) => setMessage({ ok, text });
  const act = async (path: string, body: unknown, after?: () => void) => {
    try {
      const r = await api<{ message: string }>(`${base}${path}`, { method: "POST", body });
      say(true, r.message);
      after?.();
      reload();
    } catch (err) {
      say(false, (err as ApiError).message);
    }
  };

  return (
    <>
      <h1>Products and their packaging</h1>
      <p className="lede">
        List what you sell, ask each supplier for the weight and material of what they make for you, then say which products use
        which item. A product with no packaging adds nothing to the fee until it has some.
      </p>
      {message && <p className={message.ok ? "saved" : "problems"} role="status">{message.text}</p>}

      <h2>Products</h2>
      {data.skus.length === 0 ? <p className="muted">No products on the list yet. Add them below.</p> : (
        <table>
          <thead><tr><th>Product</th><th>Packaging</th><th>Material</th><th>Weight</th><th></th></tr></thead>
          <tbody>
            {data.skus.map((s) => {
              const remove = (
                <button className="quiet" onClick={() => confirm(`Take ${s.code} off the list? Its sales stay on file.`) && act("/skus/remove", { code: s.code })}>Remove</button>
              );
              return s.components.length === 0 ? (
                <tr key={s.code}><td>{s.name}<br /><span className="muted">{s.code}</span></td><td colSpan={3} className="muted">No packaging yet</td><td>{remove}</td></tr>
              ) : s.components.map((c, i) => (
                <tr key={s.code + i}>
                  <td>{i === 0 && <>{s.name}<br /><span className="muted">{s.code}</span></>}</td>
                  <td>{c.perSku > 1 ? `${c.perSku} × ` : ""}{c.item}<br /><span className="muted">{c.kind}, from {c.supplier}</span></td>
                  <td>{c.material}</td>
                  <td className="num">{c.grams} g</td>
                  <td>{i === 0 && remove}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      )}
      {data.unlisted.length > 0 && <Unlisted rows={data.unlisted} act={act} />}
      <AddProducts act={act} />

      <h2 className="spaced">Ask a supplier</h2>
      <AskSupplier base={base} say={say} reload={reload} />

      {data.waiting.length > 0 && (
        <>
          <h2 className="spaced">Waiting on suppliers</h2>
          <table>
            <thead><tr><th>Supplier</th><th>What we asked for</th><th>Asked</th><th>Their link</th></tr></thead>
            <tbody>
              {data.waiting.map((w) => (
                <tr key={w.id}>
                  <td>{w.supplier}{w.email && <><br /><span className="muted">{w.email}</span></>}</td>
                  <td>{w.items.join("; ")}</td>
                  <td className="date">
                    {day(w.sent_at)}
                    {w.overdue && <><br /><span className="muted">over three weeks; we're chasing</span></>}
                    {w.emailed_at && <><br /><span className="muted">emailed {day(w.emailed_at)}</span></>}
                  </td>
                  <td>
                    <button className="quiet" onClick={() => navigator.clipboard?.writeText(w.link).then(() => say(true, `Copied ${w.supplier}'s link. It's the only key to their form, so send it to them and nobody else.`))}>Copy link</button>{" "}
                    <button className="quiet" onClick={() => {
                      const to = w.email ?? prompt(`What's ${w.supplier}'s email address?`);
                      if (to) act(`/spec-requests/${w.id}/email`, { email: w.email ? undefined : to });
                    }}>{w.emailed_at ? "Email again" : "Email it"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2 className="spaced">What suppliers sent</h2>
      {data.specs.length === 0 ? <p className="muted">Nothing yet. Each supplier's answers show up here as soon as they send the form.</p> : (
        <table>
          <thead><tr><th>Item</th><th>Material</th><th>Weight</th><th>Used on</th></tr></thead>
          <tbody>
            {data.specs.map((sp) => (
              <tr key={sp.id}>
                <td>
                  {sp.item}{sp.supplierCode && <span className="muted"> ({sp.supplierCode})</span>}<br />
                  <span className="muted">{sp.kind}, from {sp.supplier}, {day(sp.submittedAt)}{sp.sharedFromAnotherBrand && ". Shared by the supplier for any brand that buys it"}</span>
                </td>
                <td>{sp.material}</td>
                <td className="num">{sp.grams} g</td>
                <td><UsedOn spec={sp} skus={data.skus} act={act} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Unlisted({ rows, act }: { rows: Packaging["unlisted"]; act: (p: string, b: unknown, after?: () => void) => Promise<void> }) {
  // Start from the name the sales files give, when they give one.
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.code, r.name ?? ""])));
  return (
    <div className="note">
      <strong>In your sales files but not on your list ({rows.length})</strong>
      <p>Sales of these don't count toward any fee until they're on the list. Name each one and add it.</p>
      <table>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code}>
              <td>{r.code}<br /><span className="muted">{r.units.toLocaleString("en-US")} sold</span></td>
              <td><input type="text" aria-label={`Name of ${r.code}`} placeholder="Product name" value={names[r.code] ?? ""}
                onChange={(e) => setNames({ ...names, [r.code]: e.target.value })} /></td>
              <td><button className="quiet" onClick={() => act("/skus", { skus: [{ code: r.code, name: names[r.code] ?? "" }] })}>Add</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 1 && (
        <button className="quiet" onClick={() => act("/skus", { skus: rows.map((r) => ({ code: r.code, name: names[r.code] ?? "" })) })}>
          Add all {rows.length}
        </button>
      )}
    </div>
  );
}

function AddProducts({ act }: { act: (p: string, b: unknown, after?: () => void) => Promise<void> }) {
  const [text, setText] = useState("");
  return (
    <form className="spaced" onSubmit={(e) => { e.preventDefault(); act("/skus", { text }, () => setText("")); }}>
      <div className="field">
        <label htmlFor="sku-list">Add products</label>
        <span className="hint">One a line: the SKU code your store uses, a comma, then the product's name. You can paste the first two columns of a spreadsheet. A code already on the list takes the new name.</span>
        <textarea id="sku-list" rows={4} required value={text} onChange={(e) => setText(e.target.value)} placeholder={"QC-AB-10, Apple butter, 10 oz jar\nQC-HM-12, Wildflower honey, 12 oz"} />
      </div>
      <button className="primary">Add to the list</button>
    </form>
  );
}

function AskSupplier({ base, say, reload }: { base: string; say: Say; reload: () => void }) {
  const [supplier, setSupplier] = useState("");
  const [email, setEmail] = useState("");
  const [items, setItems] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ message: string; link: string }>(`${base}/spec-requests`, { method: "POST", body: { supplier, email, items, note } });
      say(true, r.message);
      setSupplier(""); setEmail(""); setItems(""); setNote("");
      reload();
    } catch (err) {
      say(false, (err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={send}>
      <p className="muted">We email them a link to a short form. They don't need an account, and their replies come to you.</p>
      <div className="field"><label htmlFor="sup-name">Supplier's company name</label><input id="sup-name" type="text" required value={supplier} onChange={(e) => setSupplier(e.target.value)} /></div>
      <div className="field">
        <label htmlFor="sup-email">Their email</label>
        <span className="hint">Leave it empty to send the link yourself.</span>
        <input id="sup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="sup-items">What you buy from them</label>
        <span className="hint">One a line, the way their invoices name it: "63 mm metal lug lid", "10 oz glass jar".</span>
        <textarea id="sup-items" rows={3} required value={items} onChange={(e) => setItems(e.target.value)} />
      </div>
      <div className="field"><label htmlFor="sup-note">A note for them, if you like</label><textarea id="sup-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button className="primary" disabled={busy}>{busy ? "Sending…" : "Send the request"}</button>
    </form>
  );
}

function UsedOn({ spec, skus, act }: { spec: Packaging["specs"][number]; skus: Packaging["skus"]; act: (p: string, b: unknown, after?: () => void) => Promise<void> }) {
  const [sku, setSku] = useState("");
  const [units, setUnits] = useState("1");
  const free = skus.filter((s) => !spec.on.some((o) => o.code === s.code));
  return (
    <>
      {spec.on.map((o) => (
        <div key={o.code}>
          {o.units > 1 ? `${o.units} × ` : ""}{o.code}{" "}
          <button className="link" aria-label={`Take it off ${o.code}`} onClick={() => act(`/specs/${spec.id}/unlink`, { sku: o.code })}>remove</button>
        </div>
      ))}
      {free.length > 0 && (
        <form className="link-form" onSubmit={(e) => { e.preventDefault(); act(`/specs/${spec.id}/link`, { skus: [sku], units: Number(units) }, () => setSku("")); }}>
          <select aria-label={`Product that uses ${spec.item}`} required value={sku} onChange={(e) => setSku(e.target.value)}>
            <option value="">Add to a product…</option>
            {free.map((s) => <option key={s.code} value={s.code}>{s.code}, {s.name}</option>)}
          </select>
          <input aria-label="How many on each" type="number" min={1} value={units} onChange={(e) => setUnits(e.target.value)} />
          <button className="quiet">Add</button>
        </form>
      )}
    </>
  );
}
