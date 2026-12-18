import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "./app.css";
import { api, ApiError, day, go, type Me } from "./api.ts";
import { LinkLanding, SignIn, Start } from "./sign-in.tsx";
import { ActivityView, Estimate, People, Sales } from "./brand.tsx";
import { PackagingView } from "./packaging.tsx";
import { ReviewView } from "./review.tsx";
import { BillingView } from "./billing.tsx";
import { ReportsView } from "./reports.tsx";

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return path;
}

/** A link that changes screen without reloading. */
function A({ to, children, current }: { to: string; children: React.ReactNode; current?: boolean }) {
  return (
    <a href={to} aria-current={current ? "page" : undefined}
      onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } }}>{children}</a>
  );
}

function App() {
  const path = usePath();
  if (path === "/start") return <Start />;
  if (path === "/sign-in") return <SignIn />;
  if (path === "/sign-in/link") return <LinkLanding />;
  return <SignedIn path={path} />;
}

function SignedIn({ path }: { path: string }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Me>("/api/app/me").then(setMe).catch((e: ApiError) => e.status !== 401 && setError(e.message));
  }, [path === "/app"]);

  if (error) return <main><p className="problems">{error}</p></main>;
  if (!me) return <main><p className="muted">Loading…</p></main>;

  const signOut = async () => {
    await api("/api/auth/sign-out", { method: "POST", body: {} }).catch(() => undefined);
    go("/sign-in");
  };
  const m = /^\/app\/brands\/([0-9a-f-]{36})(?:\/(sales|packaging|reports|people|billing|activity|review))?\/?$/.exec(path);
  const brand = m ? me.brands.find((b) => b.id === m[1]) : undefined;

  let body: React.ReactNode;
  if (path === "/app" || path === "/app/") body = <Home me={me} />;
  else if (m && !brand) body = <p className="problems">There's no brand here that you can see. If someone invited you, sign in with the address their email went to.</p>;
  else if (m && brand) {
    const tab = m[2] ?? "estimate";
    const base = `/app/brands/${brand.id}`;
    body = (
      <>
        <p className="muted">{brand.name}</p>
        <nav className="tabs">
          <A to={base} current={tab === "estimate"}>Estimate</A>
          <A to={`${base}/sales`} current={tab === "sales"}>Sales files</A>
          <A to={`${base}/packaging`} current={tab === "packaging"}>Packaging</A>
          <A to={`${base}/reports`} current={tab === "reports"}>Reports</A>
          <A to={`${base}/people`} current={tab === "people"}>People</A>
          <A to={`${base}/billing`} current={tab === "billing"}>Billing</A>
          <A to={`${base}/activity`} current={tab === "activity"}>Activity</A>
          {me.isStaff && <A to={`${base}/review`} current={tab === "review"}>Our calls</A>}
        </nav>
        {tab === "estimate" && <Estimate brandId={brand.id} />}
        {tab === "sales" && <Sales brandId={brand.id} />}
        {tab === "packaging" && <PackagingView brandId={brand.id} />}
        {tab === "people" && <People brandId={brand.id} me={me} />}
        {tab === "reports" && <ReportsView brandId={brand.id} />}
        {tab === "billing" && <BillingView brandId={brand.id} />}
        {tab === "activity" && <ActivityView brandId={brand.id} isStaff={me.isStaff} />}
        {tab === "review" && me.isStaff && <ReviewView brandId={brand.id} />}
      </>
    );
  } else body = <p className="problems">There's no page at this address. <A to="/app">Go to your brands</A>.</p>;

  return (
    <>
      <div className="bar">
        <span>{me.isStaff || me.brands.length > 1 ? <A to="/app">{me.isStaff ? "All brands" : "Your brands"}</A> : <strong>Packaging filings</strong>}</span>
        <span className="who">{me.email}{me.isStaff && " (staff)"} · <button className="link" onClick={signOut}>Sign out</button></span>
      </div>
      <main className="wide">{body}</main>
    </>
  );
}

function Home({ me }: { me: Me }) {
  useEffect(() => {
    // One brand: go straight to it.
    if (!me.isStaff && me.brands.length === 1) go(`/app/brands/${me.brands[0].id}`, { replace: true });
  }, [me]);
  if (me.isStaff) return <StaffBrands />;
  if (me.brands.length === 0) {
    return (
      <>
        <h1>You're signed in, but not part of a brand yet</h1>
        <p className="lede">The person who invited you may have removed you, or used another address. Ask them to add {me.email}.</p>
        <p>If you were setting up a new brand, someone else took its name before you confirmed your email. <a href="/start">Set it up again</a> under another name, or reply to any email from us.</p>
      </>
    );
  }
  return (
    <>
      <h1>Your brands</h1>
      <ul>{me.brands.map((b) => <li key={b.id}><A to={`/app/brands/${b.id}`}>{b.name}</A> <span className="muted">({b.role})</span></li>)}</ul>
    </>
  );
}

interface BrandRow { id: string; name: string; contact_name: string | null; contact_email: string | null; skus: number; people: number; open_requests: number; open_alerts: number; last_import: string | null }

function StaffBrands() {
  const [rows, setRows] = useState<BrandRow[] | null>(null);
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<{ brands: BrandRow[] }>("/api/app/brands").then((r) => setRows(r.brands)).catch((e: ApiError) => setMessage({ ok: false, text: e.message }));
  useEffect(() => { load(); }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      const b = await api<{ id: string; name: string; message: string }>("/api/app/brands", { method: "POST", body: { name, contactName, contactEmail } });
      setMessage({ ok: true, text: b.message });
      setName(""); setContactName(""); setContactEmail("");
      load();
    } catch (err) {
      setMessage({ ok: false, text: (err as ApiError).message });
    }
  }

  return (
    <>
      <h1>Brands we file for</h1>
      {message && <p className={message.ok ? "saved" : "problems"} role="status">{message.text}</p>}
      {rows && (
        <table>
          <thead><tr><th>Brand</th><th>Contact</th><th>Products</th><th>People</th><th>Specs out</th><th>Needs attention</th><th>Last sales file</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td><A to={`/app/brands/${b.id}`}>{b.name}</A></td>
                <td>{b.contact_name ?? ""}{b.contact_email && <><br /><span className="muted">{b.contact_email}</span></>}</td>
                <td className="num">{b.skus}</td>
                <td className="num">{b.people}</td>
                <td className="num">{b.open_requests}</td>
                <td className="num">{b.open_alerts ? <A to={`/app/brands/${b.id}/activity`}>{b.open_alerts}</A> : 0}</td>
                <td>{b.last_import ? day(b.last_import) : <span className="muted">None yet</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Add a brand</h2>
      <p className="muted">Brands can also set themselves up at <a href="/start">/start</a>. The owner's email gets an invitation to sign in.</p>
      <form className="inline-form" onSubmit={add}>
        <div className="field"><label htmlFor="b-name">Brand name</label><input id="b-name" type="text" required value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label htmlFor="b-contact">Contact</label><input id="b-contact" type="text" value={contactName} onChange={(e) => setContactName(e.target.value)} /></div>
        <div className="field"><label htmlFor="b-email">Owner's email</label><input id="b-email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} /></div>
        <button className="primary">Add</button>
      </form>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
