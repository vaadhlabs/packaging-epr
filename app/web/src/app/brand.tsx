import { useEffect, useState } from "react";
import { api, ApiError, day, money, num, STATE_NAMES, type EstimateView, type Me, type StateView } from "./api.ts";

export function useLoad<T>(path: string, deps: unknown[] = []): [T | null, string | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    setError(null);
    api<T>(path).then(setData).catch((e: ApiError) => e.status !== 401 && setError(e.message));
  }, [path, n, ...deps]);
  return [data, error, () => setN((x) => x + 1)];
}

export const Failed = ({ message }: { message: string }) => <p className="problems" role="alert">{message}</p>;
export const Loading = () => <p className="muted">Loading…</p>;

export function Estimate({ brandId }: { brandId: string }) {
  const [data, error] = useLoad<{ name: string; estimate: EstimateView }>(`/api/app/brands/${brandId}`);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const est = data.estimate;
  return (
    <>
      <h1>What {data.name} is likely to owe</h1>
      <p className="lede">
        On {est.dataYear} sales, which go on the reports due 31 May {est.dataYear + 1} and set the {est.programYear} fees.
        {stale(est) && ` CAA hasn't published ${est.programYear} rates yet, so these figures use the ${stale(est)} rates, the latest there are.`}{" "}
        CAA's invoice is the amount due; this is our estimate from your sales files and your suppliers' specs.
      </p>
      <div className="states">
        {est.states.map((s) => <StateSummary key={s.state} s={s} year={est.dataYear} />)}
      </div>
      <p><a href={`/api/app/brands/${brandId}/estimate.csv`}>Download every line as a spreadsheet</a>, with the order counts, specs and the CAA page each rate came from.</p>
      {est.waitingOn.length > 0 && (
        <div className="note">
          <strong>Still waiting on specs from these suppliers.</strong> Whatever they make isn't in any state's figure yet.
          <ul>{est.waitingOn.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {est.salesNotes.length > 0 && (
        <div className="note">
          <strong>Worth checking in your sales files:</strong>
          <ul>{est.salesNotes.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {est.states.map((s) => s.lines.length > 0 && <StateLines key={s.state} s={s} />)}
    </>
  );
}

/** The rates year every state fell back to, when CAA hasn't published the one that applies. */
function stale(est: EstimateView): number | null {
  const years = [...new Set(est.states.map((s) => s.ratesYear).filter((y): y is number => y !== null))];
  return years.length === 1 && years[0] < est.programYear ? years[0] : null;
}

function StateSummary({ s, year }: { s: StateView; year: number }) {
  const name = STATE_NAMES[s.state];
  if (s.ratesYear === null) return <section><h3>{name}</h3><p>Not priced. {s.ratesNote}</p></section>;
  if (s.lines.length === 0 && s.gaps.length === 0) return <section><h3>{name}</h3><p className="muted">No sales shipped here in {year}.</p></section>;
  return (
    <section>
      <h3>{name}</h3>
      <p className="figure">{money(s.perPoundTotal)}</p>
      <p className="muted">at per-pound rates, on {num(s.poundsPriced, 1)} lb of packaging.</p>
      {s.flat && (
        <p>
          Or a flat {money(s.flat.fee)}, since {num(s.flat.tons, 2)} {s.flat.tonUnit} tons falls in the {s.flat.tier.minTons} to{" "}
          {s.flat.tier.maxTons} ton tier. {s.flat.fee < s.perPoundTotal ? "That's lower." : "Per-pound is lower."}
        </p>
      )}
      {s.flatNote && <p className="muted">{s.flatNote}</p>}
      {s.gaps.length > 0 && (
        <div className="note"><strong>Not in the figure yet ({s.gaps.length})</strong><ul>{s.gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>
      )}
      {s.possibleDuplicates.length > 0 && (
        <div className="note"><strong>Maybe counted twice ({s.possibleDuplicates.length})</strong><ul>{s.possibleDuplicates.map((g) => <li key={g}>{g}</li>)}</ul></div>
      )}
    </section>
  );
}

function StateLines({ s }: { s: StateView }) {
  return (
    <section>
      <h2>{STATE_NAMES[s.state]}, line by line</h2>
      {s.sourceNotes.map((n) => <p key={n} className="muted">{n}</p>)}
      <table>
        <thead><tr><th>Product</th><th>Packaging</th><th>Units</th><th>Pounds</th><th>CAA category</th><th>Fee</th></tr></thead>
        <tbody>
          {s.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.product ?? l.sku}<br /><span className="muted">{l.sku}</span></td>
              <td>{l.component}<br /><span className="muted">{l.supplier}</span></td>
              <td className="num">{num(l.unitsSold)}</td>
              <td className="num">{num(l.pounds, 1)}</td>
              <td>{l.categoryName ?? <span className="muted">{l.gap}</span>}</td>
              <td className="num">{l.fee === null ? "Not yet" : money(l.fee)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface ImportRow { id: string; source: string; file_name: string | null; imported_at: string; lines_added: number; lines_already_counted: number; lines_set_aside: number; uploaded_by: string | null }
interface UploadResult {
  source: string; rowsRead: number; added: number; alreadyCounted: number; linked: number;
  setAside: { reason: string; rows: number; units: number }[]; unknownSkus: string[]; changedSinceFirstImport: string[];
}

export function Sales({ brandId }: { brandId: string }) {
  const [data, error, reload] = useLoad<{ imports: ImportRow[] }>(`/api/app/brands/${brandId}/sales`);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      setResult(await api<UploadResult>(`/api/app/brands/${brandId}/sales`, { method: "POST", body: { fileName: file.name, text: await file.text() } }));
      reload();
    } catch (err) {
      setProblem((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Sales files</h1>
      <p className="lede">
        Upload a year of orders from each place you sell. We tell the file apart by its columns, count each order once even
        when it's in two files, and leave out cancelled, foreign and unshipped orders.
      </p>
      <ul>
        <li><strong>Shopify:</strong> Orders, Export, all orders as CSV.</li>
        <li><strong>Amazon:</strong> Seller Central, Reports, Fulfillment, All Orders, as a flat file.</li>
        <li><strong>Wholesale:</strong> a sheet saved as CSV with an invoice number, date, ship-to state, SKU and quantity. If a wholesale order is also in Shopify, add a "Shopify order" column with its number, so it counts once.</li>
      </ul>
      <div className="field">
        <label htmlFor="file">Choose a file</label>
        <input id="file" type="file" accept=".csv,.txt,.tsv" onChange={upload} disabled={busy} />
        {busy && <span className="hint">Reading the file…</span>}
      </div>
      {problem && <Failed message={problem} />}
      {result && (
        <div className="saved" role="status">
          <p><strong>Read {num(result.rowsRead)} rows from the {result.source} file.</strong> {num(result.added)} order lines added, {num(result.alreadyCounted)} already here from an earlier upload.</p>
          {result.linked > 0 && <p>{num(result.linked)} lines name the same order in another file, and count once with it.</p>}
          {result.setAside.length > 0 && <ul>{result.setAside.map((s) => <li key={s.reason}>Left out: {s.reason}, {num(s.rows)} rows{s.units ? `, ${num(s.units)} units` : ""}.</li>)}</ul>}
          {result.unknownSkus.length > 0 && <p>These SKUs aren't on your product list yet, so they can't be priced: {result.unknownSkus.join(", ")}. Tell us and we'll add them.</p>}
          {result.changedSinceFirstImport.length > 0 && <p>Some orders have a different quantity from the first upload, so we kept the first figure: {result.changedSinceFirstImport.slice(0, 5).join("; ")}.</p>}
        </div>
      )}
      <h2>Uploaded so far</h2>
      {error && <Failed message={error} />}
      {data && (data.imports.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Source</th><th>File</th><th>Added</th><th>Already here</th><th>Left out</th></tr></thead>
          <tbody>
            {data.imports.map((i) => (
              <tr key={i.id}>
                <td className="date">{day(i.imported_at)}<br /><span className="muted">{i.uploaded_by ?? "Set up by us"}</span></td>
                <td>{i.source}</td>
                <td>{i.file_name ?? <span className="muted">no name</span>}</td>
                <td className="num">{num(i.lines_added)}</td>
                <td className="num">{num(i.lines_already_counted)}</td>
                <td className="num">{num(i.lines_set_aside)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </>
  );
}

interface Packaging {
  skus: { code: string; name: string; components: { item: string; supplier: string; material: string; kind: string; grams: number; perSku: number }[] }[];
  waiting: { supplier: string; items: string[]; sent_at: string; overdue: boolean }[];
}

export function PackagingView({ brandId }: { brandId: string }) {
  const [data, error] = useLoad<Packaging>(`/api/app/brands/${brandId}/packaging`);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h1>Products and their packaging</h1>
      <p className="lede">Each product's packaging, as its suppliers described it. A product with nothing listed adds nothing to the fee until its specs come in.</p>
      {data.waiting.length > 0 && (
        <>
          <h2>Waiting on suppliers</h2>
          <table>
            <thead><tr><th>Supplier</th><th>What we asked for</th><th>Asked</th></tr></thead>
            <tbody>
              {data.waiting.map((w, i) => (
                <tr key={i}>
                  <td>{w.supplier}</td>
                  <td>{w.items.join("; ")}</td>
                  <td className="date">{day(w.sent_at)}{w.overdue && <><br /><span className="muted">over three weeks; we're chasing</span></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h2>Products</h2>
      <table>
        <thead><tr><th>Product</th><th>Packaging</th><th>Material</th><th>Weight</th></tr></thead>
        <tbody>
          {data.skus.map((s) => s.components.length === 0 ? (
            <tr key={s.code}><td>{s.name}<br /><span className="muted">{s.code}</span></td><td colSpan={3} className="muted">No packaging on file yet</td></tr>
          ) : s.components.map((c, i) => (
            <tr key={s.code + i}>
              <td>{i === 0 && <>{s.name}<br /><span className="muted">{s.code}</span></>}</td>
              <td>{c.perSku > 1 ? `${c.perSku} × ` : ""}{c.item}<br /><span className="muted">{c.kind}, from {c.supplier}</span></td>
              <td>{c.material}</td>
              <td className="num">{c.grams} g</td>
            </tr>
          )))}
        </tbody>
      </table>
    </>
  );
}

interface Person { id: string; email: string; name: string | null; role: "owner" | "member"; last_sign_in_at: string | null; added_by: string | null }

export function People({ brandId, me }: { brandId: string; me: Me }) {
  const [data, error, reload] = useLoad<{ canManage: boolean; people: Person[] }>(`/api/app/brands/${brandId}/people`);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"member" | "owner">("member");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ message: string }>(`/api/app/brands/${brandId}/people`, { method: "POST", body: { email, name, role } });
      setMessage({ ok: true, text: r.message });
      setEmail(""); setName("");
      reload();
    } catch (err) {
      setMessage({ ok: false, text: (err as ApiError).message });
    }
  }

  async function remove(p: Person) {
    if (!confirm(`Take ${p.email} off this brand? They lose access straight away.`)) return;
    try {
      const r = await api<{ message: string }>(`/api/app/brands/${brandId}/people/${p.id}`, { method: "DELETE" });
      setMessage({ ok: true, text: r.message });
      reload();
    } catch (err) {
      setMessage({ ok: false, text: (err as ApiError).message });
    }
  }

  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h1>Who can see this brand</h1>
      <p className="lede">Owners can add and remove people. Members can upload sales files and see the estimate. Our staff can see every brand we file for.</p>
      {message && <p className={message.ok ? "saved" : "problems"} role="status">{message.text}</p>}
      <table>
        <thead><tr><th>Person</th><th>Role</th><th>Last signed in</th>{data.canManage && <th />}</tr></thead>
        <tbody>
          {data.people.map((p) => (
            <tr key={p.id}>
              <td>{p.name ?? p.email}{p.name && <><br /><span className="muted">{p.email}</span></>}</td>
              <td>{p.role === "owner" ? "Owner" : "Member"}</td>
              <td>{p.last_sign_in_at ? day(p.last_sign_in_at) : <span className="muted">Not yet</span>}</td>
              {data.canManage && <td>{p.email !== me.email && <button className="quiet" onClick={() => remove(p)}>Remove</button>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {data.canManage && (
        <>
          <h2>Add someone</h2>
          <form className="inline-form" onSubmit={add}>
            <div className="field"><label htmlFor="p-email">Email</label><input id="p-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field"><label htmlFor="p-name">Name</label><input id="p-name" type="text" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field">
              <label htmlFor="p-role">Role</label>
              <select id="p-role" value={role} onChange={(e) => setRole(e.target.value as "member" | "owner")}>
                <option value="member">Member</option><option value="owner">Owner</option>
              </select>
            </div>
            <button className="primary">Add</button>
          </form>
          <p className="muted">We email them how to sign in. There's no password to set.</p>
        </>
      )}
    </>
  );
}

interface Activity {
  alerts: { kind: string; audience: "brand" | "staff"; message: string; opened_at: string }[];
  events: { at: string; actor: string; action: string; summary: string }[];
}

export function ActivityView({ brandId, isStaff }: { brandId: string; isStaff: boolean }) {
  const [data, error] = useLoad<Activity>(`/api/app/brands/${brandId}/activity`);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const time = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <>
      <h1>Activity</h1>
      <h2>Needs attention</h2>
      {data.alerts.length === 0 ? <p className="muted">Nothing right now.</p> : (
        <ul>
          {data.alerts.map((a, i) => (
            <li key={i}>{a.message} <span className="muted">Since {day(a.opened_at)}{isStaff && a.audience === "staff" ? ", for our staff" : ""}.</span></li>
          ))}
        </ul>
      )}
      <p className="muted">Each of these closes by itself once it's dealt with. Owners get an email when a new one opens.</p>
      <h2>Every change, newest first</h2>
      <p className="muted">Who uploaded what, who was added or removed, what suppliers sent and every decision about this brand's packaging. Nothing here can be edited or deleted.</p>
      {data.events.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
          <tbody>
            {data.events.map((e, i) => (
              <tr key={i}><td className="date">{time(e.at)}</td><td>{e.actor}</td><td>{e.summary}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
