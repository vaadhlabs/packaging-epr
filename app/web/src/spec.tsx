import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import {
  FORMATS,
  MATERIALS,
  problemsWith,
  type ComponentInput,
  type SpecRequestView,
  type SpecSubmission,
} from "../../src/shared/spec-options.ts";

const token = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() ?? "");
const api = `/api/spec-requests/${encodeURIComponent(token)}`;

const UNREACHABLE =
  "We couldn't reach our server. Check your internet connection, then reload this page. Anything you typed is still here until you reload.";

const blank = (stockItem = ""): ComponentInput => ({
  stockItem,
  supplierCode: "",
  format: "" as ComponentInput["format"],
  material: "" as ComponentInput["material"],
  weightGrams: NaN,
  recycledPct: NaN,
  notes: "",
  shareScope: "" as ComponentInput["shareScope"],
});

const label = (list: readonly (readonly [string, string])[], key: string) => list.find(([k]) => k === key)?.[1] ?? key;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

function App() {
  const [view, setView] = useState<SpecRequestView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch(api)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.message ?? UNREACHABLE);
        setView(body);
        setEditing(!body.answeredAt);
      })
      .catch((e: Error) => setLoadError(e.message === "Failed to fetch" ? UNREACHABLE : e.message));
  }, []);

  if (loadError) {
    return (
      <main>
        <h1>We can't open this request</h1>
        <p className="lede">{loadError}</p>
      </main>
    );
  }
  if (!view) return <main><p className="muted">Loading the request…</p></main>;

  return (
    <main>
      <h1>Packaging details for {view.brand}</h1>
      <p className="lede">
        {view.brand} buys the items below from {view.supplier}. The states it sells in charge brands a yearly fee by the
        weight and material of their packaging, so {view.brand} needs these figures from you. Fill each item in once. With
        the spec sheet to hand it takes about five minutes.
      </p>
      {view.note && <p><strong>A note from us:</strong> {view.note}</p>}
      {saved && (
        <p className="saved" role="status">
          Thank you. {view.brand} has your figures now. If anything changes, come back to this same link.
        </p>
      )}
      {view.components.length > 0 && <Sent view={view} />}
      {editing ? (
        <SpecForm view={view} onSaved={(v) => { setView(v); setEditing(false); setSaved(true); scrollTo(0, 0); }} />
      ) : (
        <p>
          <button className="quiet" onClick={() => setEditing(true)}>Send a correction or another item</button>
        </p>
      )}
      <footer>
        Questions about this request? Reply to the email this link came in and a person will answer. Asked on{" "}
        {day(view.sentAt)}.
      </footer>
    </main>
  );
}

function Sent({ view }: { view: SpecRequestView }) {
  return (
    <section>
      <h2>What you've sent so far</h2>
      <p className="muted">
        {view.brand} sees these figures. If you send a correction we keep the earlier figures too, so there's a record of
        what changed.
      </p>
      <table>
        <thead>
          <tr><th>Item</th><th>Material</th><th>Weight</th><th>Recycled</th><th>Who may use it</th></tr>
        </thead>
        <tbody>
          {view.components.map((c, i) => (
            <tr key={i}>
              <td>{c.stockItem}{c.supplierCode && <span className="muted"> ({c.supplierCode})</span>}<br />
                <span className="muted">{label(FORMATS, c.format)}, sent {day(c.submittedAt)} by {c.submittedBy}</span></td>
              <td>{label(MATERIALS, c.material)}</td>
              <td className="num">{c.weightGrams} g</td>
              <td className="num">{c.recycledPct}%</td>
              <td>{c.shareScope === "any_buyer" ? "Any brand buying this item" : `${view.brand} only`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function SpecForm({ view, onSaved }: { view: SpecRequestView; onSaved: (v: SpecRequestView) => void }) {
  const [items, setItems] = useState<ComponentInput[]>(() =>
    view.components.length ? [blank()] : view.items.map((i) => blank(i)),
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const update = (i: number, patch: Partial<ComponentInput>) =>
    setItems((all) => all.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const submission: SpecSubmission = { name, email, components: items };
    const found = problemsWith(submission);
    setProblems(found);
    if (found.length) return;
    setSaving(true);
    try {
      const r = await fetch(`${api}/components`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(submission),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        setProblems(body.problems ?? [body.message ?? UNREACHABLE]);
        return;
      }
      onSaved(body);
    } catch {
      setProblems([UNREACHABLE]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={send} noValidate>
      <h2>{view.components.length ? "Send a correction or another item" : "The items"}</h2>
      {items.map((c, i) => (
        <div className="item" key={i}>
          <div className="item-head">
            <h3>Item {i + 1}</h3>
            {items.length > 1 && (
              <button type="button" className="quiet" onClick={() => setItems((all) => all.filter((_, j) => j !== i))}>
                Remove this item
              </button>
            )}
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor={`stock-${i}`}>What it is</label>
              <input id={`stock-${i}`} type="text" value={c.stockItem} onChange={(e) => update(i, { stockItem: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={`code-${i}`}>
                Your item code
                <span className="hint">Leave it empty if there isn't one.</span>
              </label>
              <input id={`code-${i}`} type="text" value={c.supplierCode} onChange={(e) => update(i, { supplierCode: e.target.value })} />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor={`format-${i}`}>Kind of item</label>
              <select id={`format-${i}`} value={c.format} onChange={(e) => update(i, { format: e.target.value as ComponentInput["format"] })}>
                <option value="">Choose one</option>
                {FORMATS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`material-${i}`}>Main material</label>
              <select id={`material-${i}`} value={c.material} onChange={(e) => update(i, { material: e.target.value as ComponentInput["material"] })}>
                <option value="">Choose one</option>
                {MATERIALS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor={`weight-${i}`}>
                Empty weight of one, in grams
                <span className="hint">The item on its own, without the product or other parts.</span>
              </label>
              <input id={`weight-${i}`} type="number" inputMode="decimal" min="0" step="any"
                value={Number.isNaN(c.weightGrams) ? "" : c.weightGrams}
                onChange={(e) => update(i, { weightGrams: e.target.value === "" ? NaN : Number(e.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor={`recycled-${i}`}>
                Post-consumer recycled content, %
                <span className="hint">Enter 0 if there is none.</span>
              </label>
              <input id={`recycled-${i}`} type="number" inputMode="decimal" min="0" max="100" step="any"
                value={Number.isNaN(c.recycledPct) ? "" : c.recycledPct}
                onChange={(e) => update(i, { recycledPct: e.target.value === "" ? NaN : Number(e.target.value) })} />
            </div>
          </div>
          <div className="field">
            <label htmlFor={`notes-${i}`}>
              Anything else a recycler would want to know
              <span className="hint">For example the layers in a laminate, a metal spring in a pump, or a liner inside a lid.</span>
            </label>
            <textarea id={`notes-${i}`} value={c.notes} onChange={(e) => update(i, { notes: e.target.value })} />
          </div>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="legend">Who may use these figures</legend>
            <label className="choice">
              <input type="radio" name={`share-${i}`} checked={c.shareScope === "requesting_brand"}
                onChange={() => update(i, { shareScope: "requesting_brand" })} />
              <span>Only {view.brand}.</span>
            </label>
            <label className="choice">
              <input type="radio" name={`share-${i}`} checked={c.shareScope === "any_buyer"}
                onChange={() => update(i, { shareScope: "any_buyer" })} />
              <span>
                Any brand that buys this same item from {view.supplier}. We'll use your figures for them too, and
                you won't be asked for this item again.
              </span>
            </label>
          </fieldset>
        </div>
      ))}
      <p>
        <button type="button" className="quiet" onClick={() => setItems((all) => [...all, blank()])}>Add another item</button>
      </p>

      <h2>Who's sending this</h2>
      <div className="row">
        <div className="field">
          <label htmlFor="name">Your name</label>
          <input id="name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="email">
            Your email
            <span className="hint">Only used if a figure needs checking.</span>
          </label>
          <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      </div>

      {problems.length > 0 && (
        <div className="problems" role="alert">
          <strong>A few details need fixing before we can save this.</strong>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      <p className="muted">By sending, you confirm these figures match what you ship to {view.brand}.</p>
      <button className="primary" type="submit" disabled={saving}>
        {saving ? "Sending…" : `Send to ${view.brand}`}
      </button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
