// Staff only: the calls the rules leave to us for one brand. Placing each
// component in a CAA category (answering the two questions the spec form
// doesn't ask, or picking a category by hand), and settling pairs of orders
// that might be one. Each answer is recorded with who gave it, and the
// estimate and the alerts pick it up on the next look.
import { useState } from "react";
import { api, ApiError, day, STATE_NAMES } from "./api.ts";
import { Failed, Loading, useLoad } from "./brand.tsx";

type St = "CA" | "CO" | "OR";
type Place = { state: St; key: string; name: string; why: string; pickedBy: string | null } | { state: St; ask: "small" | "clear" | "category"; why: string };
interface Comp {
  id: string; item: string; supplierCode: string | null; supplier: string; notes: string | null; material: string; kind: string; grams: number;
  facts: { small: boolean | null; clear: boolean | null }; factsBy: string | null; states: Place[]; skus: string[];
}
interface Order { source: string; ref: string }
interface Review {
  dataYear: number;
  components: Comp[];
  categories: Record<St, { key: string; name: string }[]>;
  duplicates: { a: Order; b: Order; names: string[]; sku: string; state: St; units: number; daysApart: number }[];
  decided: { names: string[]; same: boolean; reason: string; by: string; at: string }[];
}

type Act = (path: string, body: unknown) => Promise<boolean>;

export function ReviewView({ brandId }: { brandId: string }) {
  const [data, error, reload] = useLoad<Review>(`/api/app/brands/${brandId}/review`);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const act: Act = async (path, body) => {
    try {
      const r = await api<{ message: string }>(`/api/app/brands/${brandId}${path}`, { method: "POST", body });
      setMessage({ ok: true, text: r.message });
      reload();
      return true;
    } catch (err) {
      setMessage({ ok: false, text: (err as ApiError).message });
      return false;
    }
  };
  const open = data.components.filter((c) => c.states.some((s) => "ask" in s));

  return (
    <>
      <h1>Our calls for this brand</h1>
      <p className="lede">
        What the rules can't decide alone. Every answer is recorded with your name, and the estimate, the reports and the alerts
        use it straight away.
      </p>
      {message && <p className={message.ok ? "saved" : "problems"} role="status">{message.text}</p>}

      <h2>Packaging categories</h2>
      {data.components.length === 0 ? <p className="muted">No packaging is linked to this brand's products yet.</p> : (
        <p className="muted">{open.length === 0 ? "Every component is placed in every state." : `${open.length} of ${data.components.length} components need an answer.`}</p>
      )}
      {data.components.map((c) => <Component key={c.id} c={c} categories={data.categories} act={act} />)}

      <h2 className="spaced">Orders that might be one</h2>
      {data.duplicates.length === 0 ? <p className="muted">No unlinked look-alike orders in {data.dataYear}.</p> : (
        <table>
          <thead><tr><th>Orders</th><th>What they share</th><th>Your call</th></tr></thead>
          <tbody>{data.duplicates.map((d) => <Pair key={d.names.join("|") + d.sku + d.state} d={d} act={act} />)}</tbody>
        </table>
      )}
      {data.decided.length > 0 && (
        <>
          <h3 className="spaced">Already settled</h3>
          <ul>
            {data.decided.map((m) => (
              <li key={m.names.join("|")}>
                {m.names.join(" and ")}: {m.same ? "one order" : "separate orders"}. {m.reason} <span className="muted">({m.by}, {day(m.at)})</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Component({ c, categories, act }: { c: Comp; categories: Review["categories"]; act: Act }) {
  const asks = new Set(c.states.flatMap((s) => ("ask" in s ? [s.ask] : [])));
  return (
    <section className="report">
      <h3>{c.item} <span className="muted">from {c.supplier}</span></h3>
      <p className="muted">
        {c.kind}, {c.material}, {c.grams} g{c.supplierCode ? `, their code ${c.supplierCode}` : ""}. On {c.skus.join(", ")}.
        {c.notes && <> Supplier's notes: "{c.notes}"</>}
      </p>
      {(asks.has("small") || c.facts.small !== null) && (
        <YesNo label="Do two or more of its sides measure 2 inches or less?" value={c.facts.small} by={c.factsBy}
          onAnswer={(v) => act(`/components/${c.id}/facts`, { small: v })} />
      )}
      {(asks.has("clear") || c.facts.clear !== null) && (
        <YesNo label="Is the plastic clear (not coloured or opaque)?" value={c.facts.clear} by={c.factsBy}
          onAnswer={(v) => act(`/components/${c.id}/facts`, { clear: v })} />
      )}
      <table>
        <thead><tr><th>State</th><th>Category</th><th></th></tr></thead>
        <tbody>
          {c.states.map((s) => (
            <tr key={s.state}>
              <td>{STATE_NAMES[s.state]}</td>
              <td>
                {"ask" in s
                  ? <span className="problems-inline">Not placed. {s.why}</span>
                  : <>{s.key}, {s.name}<br /><span className="muted">{s.pickedBy ? `Picked by ${s.pickedBy}: ${s.why}` : `By the rules: ${s.why}`}</span></>}
              </td>
              <td><Pick c={c} s={s} options={categories[s.state]} act={act} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function YesNo({ label, value, by, onAnswer }: { label: string; value: boolean | null; by: string | null; onAnswer: (v: boolean) => void }) {
  return (
    <p>
      {label}{" "}
      <button className={value === true ? "primary" : "quiet"} onClick={() => onAnswer(true)}>Yes</button>{" "}
      <button className={value === false ? "primary" : "quiet"} onClick={() => onAnswer(false)}>No</button>
      {value !== null && by && <span className="muted"> Answered by {by}. It holds for every brand using this spec.</span>}
    </p>
  );
}

function Pick({ c, s, options, act }: { c: Comp; s: Place; options: { key: string; name: string }[]; act: Act }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [reason, setReason] = useState("");
  const picked = !("ask" in s) && s.pickedBy;
  if (!open) {
    return (
      <>
        <button className="quiet" onClick={() => setOpen(true)}>{"ask" in s ? "Pick a category" : "Change"}</button>
        {picked && <> <button className="link" onClick={() => act(`/components/${c.id}/category`, { state: s.state, clear: true })}>Leave it to the rules</button></>}
      </>
    );
  }
  return (
    <form className="pick-form" onSubmit={async (e) => {
      e.preventDefault();
      if (await act(`/components/${c.id}/category`, { state: s.state, key, reason })) setOpen(false);
    }}>
      <select aria-label={`${STATE_NAMES[s.state]} category`} required value={key} onChange={(e) => setKey(e.target.value)}>
        <option value="">Category…</option>
        {options.map((o) => <option key={o.key} value={o.key}>{o.key}, {o.name}</option>)}
      </select>
      <input type="text" aria-label="Why" placeholder="Why, for whoever checks the filing" required value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="primary">Save</button> <button type="button" className="quiet" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

function Pair({ d, act }: { d: Review["duplicates"][number]; act: Act }) {
  const [reason, setReason] = useState("");
  const decide = (same: boolean) => {
    if (!reason.trim()) { alert("Say why first, in a few words."); return; }
    act("/matches", { a: d.a, b: d.b, same, reason });
  };
  return (
    <tr>
      <td>{d.names[0]}<br />{d.names[1]}</td>
      <td>
        {d.units.toLocaleString("en-US")} of {d.sku} each to {STATE_NAMES[d.state]},{" "}
        {d.daysApart === 0 ? "the same day" : d.daysApart === 1 ? "a day apart" : `${d.daysApart} days apart`}. Both count until settled.
      </td>
      <td>
        <input type="text" aria-label="Why" placeholder="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="link-form">
          <button className="quiet" onClick={() => decide(true)}>One order</button>
          <button className="quiet" onClick={() => decide(false)}>Separate</button>
        </div>
      </td>
    </tr>
  );
}
