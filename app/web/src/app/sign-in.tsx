import { useEffect, useState } from "react";
import { api, ApiError, go } from "./api.ts";

const nextPath = () => {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/app") ? next : "/app";
};

export function SignIn({ notice }: { notice?: string }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ message: string }>("/api/auth/start", { method: "POST", body: { email } });
      setSent(r.message);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/code", { method: "POST", body: { email, code } });
      go(nextPath());
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Sign in</h1>
      {!sent ? (
        <>
          <p className="lede">Enter your email address. We'll send you a link and a six-digit code. There's no password.</p>
          {error && <p className="problems" role="alert">{error}</p>}
          <form onSubmit={start}>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button className="primary" disabled={busy}>{busy ? "Sending…" : "Email me a link"}</button>
          </form>
        </>
      ) : (
        <>
          <p className="lede">{sent}</p>
          <p>Open the link in the email, or type the code here:</p>
          {error && <p className="problems" role="alert">{error}</p>}
          <form onSubmit={verify}>
            <div className="field">
              <label htmlFor="code">Code</label>
              <input id="code" className="code-input" type="text" inputMode="numeric" autoComplete="one-time-code" required
                value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <button className="primary" disabled={busy}>{busy ? "Checking…" : "Sign in"}</button>{" "}
            <button type="button" className="quiet" onClick={() => { setSent(null); setCode(""); setError(null); }}>Use a different address</button>
          </form>
        </>
      )}
    </main>
  );
}

/** The page the emailed link opens. It sends the token back, then moves on. */
export function LinkLanding() {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const token = new URLSearchParams(location.search).get("t") ?? "";
    api("/api/auth/link", { method: "POST", body: { token } })
      // Replace, so the used link isn't left in the browser's history.
      .then(() => go("/app", { replace: true }))
      .catch((err: ApiError) => setError(err.message));
  }, []);
  if (error) return <SignIn notice={error} />;
  return <main><p className="muted">Signing you in…</p></main>;
}
