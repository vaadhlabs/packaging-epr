// The free checker. Runs entirely in the browser: nothing typed here is sent
// anywhere, which is also why the built page can be hosted as static files.
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { check, RULES, type Answer, type Source, type StateCode, type StateResult } from "packaging-epr-checker";

const STATES: StateCode[] = ["CA", "CO", "OR"];
const contact = import.meta.env.VITE_CONTACT_EMAIL as string | undefined;
const booking = import.meta.env.VITE_BOOKING_URL as string | undefined;
// The offer is off on the hosted page until counsel has read it; the deploy
// script builds with VITE_SHOW_OFFER=0 unless told otherwise.
const showOffer = import.meta.env.VITE_SHOW_OFFER !== "0";
// Set only when the checker is served by the app itself (vite.config.ts), so
// the hosted checker, which has no app behind it, never shows it.
const signUp = import.meta.env.VITE_SIGNUP_URL as string | undefined;

// The test quotes two prices, to half the leads each. The link in each email
// says which one that lead sees: ?price=1500 or ?price=3000. Any other value,
// or none, shows no price and leaves it for the call.
const PRICES = { "1500": "$1,500", "3000": "$3,000" } as const;
const priceParam = new URLSearchParams(location.search).get("price");
const price = priceParam && priceParam in PRICES ? PRICES[priceParam as keyof typeof PRICES] : null;

// Dates are calendar dates, not instants: format them in UTC so no time zone shifts the day.
const day = (iso: string) =>
  iso.length === 7
    ? new Date(iso + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    : new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const today = new Date().toISOString().slice(0, 10);
const dollars = (s: string) => {
  const n = Number(s.replace(/[$,\s]/g, ""));
  return s.trim() === "" || !Number.isFinite(n) ? undefined : n;
};

function list(names: string[]) {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function summary(results: StateResult[]): string {
  const applies = results.filter((r) => r.outcome === "applies").map((r) => r.name);
  const need = results.filter((r) => r.outcome === "need_more").map((r) => r.name);
  const rest = results.filter((r) => r.outcome === "exempt" || r.outcome === "no_sales").map((r) => r.name);
  const parts: string[] = [];
  if (applies.length) parts.push(`${list(applies)} ${applies.length > 1 ? "apply" : "applies"} to you.`);
  if (rest.length) parts.push(`${list(rest)} ${rest.length > 1 ? "don't" : "doesn't"}${applies.length ? "" : " apply to you"}.`);
  if (need.length) parts.push(`Add your total revenue to get an answer for ${list(need)}.`);
  return parts.join(" ");
}

function App() {
  const [sales, setSales] = useState<Record<StateCode, string>>({ CA: "", CO: "", OR: "" });
  const [revenue, setRevenue] = useState("");
  const [answers, setAnswers] = useState<Record<string, Answer>>({});

  const touched = STATES.some((s) => sales[s].trim() !== "");
  const results = useMemo(
    () =>
      check(
        {
          salesByState: Object.fromEntries(STATES.map((s) => [s, dollars(sales[s]) ?? 0])),
          grossRevenueUsd: dollars(revenue),
          answers,
        },
        RULES,
      ),
    [sales, revenue, answers],
  );

  return (
    <main>
      <h1>Do the state packaging laws apply to you?</h1>
      <p className="lede">
        Oregon and Colorado already charge brands for the packaging they sell into the state, and California sends its
        first invoices in January 2027. Each wants a yearly report of what you sold there and what it came wrapped in.
        Enter last year's sales and you'll see which states reach you, what could exempt you and the dates that matter.
      </p>
      <p className="muted">Nothing you type leaves this page. There's no sign-up.</p>

      <h2>Last year's sales</h2>
      <div className="row">
        {STATES.map((s) => {
          const name = RULES.find((r) => r.code === s)!.name;
          return (
            <div className="field" key={s}>
              <label htmlFor={`sales-${s}`}>Sales into {name}, $</label>
              <input id={`sales-${s}`} type="text" inputMode="decimal" placeholder="0"
                value={sales[s]} onChange={(e) => setSales({ ...sales, [s]: e.target.value })} />
            </div>
          );
        })}
        <div className="field">
          <label htmlFor="revenue">
            Total revenue, everywhere, $
            <span className="hint">Colorado and Oregon set their threshold on this, not on sales into the state.</span>
          </label>
          <input id="revenue" type="text" inputMode="decimal" value={revenue} onChange={(e) => setRevenue(e.target.value)} />
        </div>
      </div>
      <p className="muted">
        Count sales through retailers, distributors and marketplaces that ship into the state, not only your own store.
      </p>

      {touched && (
        <>
          <p className="verdict" role="status">{summary(results)}</p>
          {results.map((r) => (
            <StateSection key={r.state} result={r} answers={answers} setAnswer={(k, v) => setAnswers({ ...answers, [k]: v })} />
          ))}
          {showOffer && results.some((r) => r.outcome === "applies") && <Offer />}
        </>
      )}

      <footer>
        <p>
          Every rule on this page links to the law or agency page it comes from, with the day we last read it. Rules
          change: check the source before you rely on a date. This page isn't legal advice.
        </p>
      </footer>
    </main>
  );
}

function Offer() {
  return (
    <section className="offer">
      <h2>We can file these reports for you</h2>
      <p>
        We prepare and file these reports for small brands. The hard part is usually getting weights and materials from
        your co-packer and packaging suppliers. We ask them for you.
      </p>
      <p>
        {price ? `${price}, a fixed price,` : "A fixed price"} covers preparing and filing your 2027 reports for California,
        Colorado and Oregon. You pay a $500 deposit now, and it's taken off the fee. If we can't file for you, we refund it.
      </p>
      <p>
        On a 20-minute call we'll show you exactly what we'd need from you.{" "}
        {booking ? (
          <a className="button" href={booking} target="_blank" rel="noreferrer">Pick a time for the call</a>
        ) : contact ? (
          <>Write to <a href={`mailto:${contact}`}>{contact}</a> and we'll set it up.</>
        ) : (
          <>Reply to the email that brought you here and we'll set it up.</>
        )}
      </p>
      {signUp && (
        <>
          <p>Rather start now? Upload your sales files and see each state's likely fee before you pay anything.</p>
          <p><a className="button" href={signUp}>Set up your brand</a></p>
        </>
      )}
    </section>
  );
}

function Cite({ source }: { source: Source }) {
  return (
    <span className="cite">
      <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>, read {day(source.checkedOn)}
    </span>
  );
}

function StateSection({ result, answers, setAnswer }: {
  result: StateResult;
  answers: Record<string, Answer>;
  setAnswer: (key: string, value: Answer) => void;
}) {
  const { rule } = result;
  const exemptionsToAsk = result.outcome === "applies" || rule.exemptions.some((e) => answers[`${rule.code}.${e.id}`] === "yes");
  return (
    <section className={`state state-${result.outcome}`}>
      <h2>{rule.name}</h2>
      <p className="state-headline">{result.headline}</p>
      {result.reasons.map((r) => <p key={r}>{r}</p>)}
      <p className="muted">
        The law: {rule.law.name} ({rule.law.citation}). <Cite source={rule.law.source} />. Threshold:{" "}
        <Cite source={rule.threshold.source} />.
        {rule.claimingExemption && result.outcome === "exempt" && <> Claiming it: <Cite source={rule.claimingExemption.source} />.</>}
      </p>

      {exemptionsToAsk && rule.exemptions.length > 0 && (
        <>
          <h3>Could an exemption cover you?</h3>
          {rule.exemptions.map((e) => {
            const key = `${rule.code}.${e.id}`;
            return (
              <fieldset className="question" key={key}>
                <legend>{e.question}</legend>
                {(["yes", "no", "unsure"] as Answer[]).map((v) => (
                  <label className="choice inline" key={v}>
                    <input type="radio" name={key} checked={(answers[key] ?? "unsure") === v} onChange={() => setAnswer(key, v)} />
                    {v === "unsure" ? "Not sure" : v === "yes" ? "Yes" : "No"}
                  </label>
                ))}
                <span className="muted"><Cite source={e.source} /></span>
              </fieldset>
            );
          })}
        </>
      )}

      {result.outcome !== "no_sales" && rule.dates.length > 0 && (
        <>
          <h3>Dates</h3>
          <table>
            <tbody>
              {rule.dates.map((d) => (
                <tr key={d.what}>
                  <td className="num date">
                    {d.date ? day(d.date) : "Not set yet"}
                    {d.date && d.date.length === 10 && d.date < today && <><br /><span className="muted">Already passed</span></>}
                  </td>
                  <td>{d.what}{d.note && <> {d.note}</>}<br /><span className="muted"><Cite source={d.source} /></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {rule.disputes.map((d) => (
        <div className="dispute" key={d.topic}>
          <h3>Sources disagree: {d.topic}</h3>
          <ul>
            {d.positions.map((p) => <li key={p.source.url + p.says}>{p.says} <span className="muted"><Cite source={p.source} /></span></li>)}
          </ul>
          <p>{d.meanwhile}</p>
        </div>
      ))}

      {result.outcome === "applies" && rule.penalty && (
        <p>{rule.penalty.plain} <span className="muted"><Cite source={rule.penalty.source} /></span></p>
      )}
      {result.outcome === "applies" && (
        <p className="muted">
          Brands report through {rule.pro.name}: <a href={rule.pro.url} target="_blank" rel="noreferrer">{rule.pro.url.replace(/^https?:\/\//, "")}</a>
        </p>
      )}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
