import { money, num, STATE_NAMES } from "./api.ts";
import { Failed, Loading, useLoad } from "./brand.tsx";

interface Report {
  state: "CA" | "CO" | "OR";
  dataYear: number;
  reportDue: string;
  ratesYear: number | null;
  rows: { code: string | null; name: string; pounds: number; components: number; fee: number }[];
  totals: { pounds: number; components: number; fee: number };
  blockers: string[];
}

export function ReportsView({ brandId }: { brandId: string }) {
  const [data, error] = useLoad<{ layout: string; reports: Report[] }>(`/api/app/brands/${brandId}/reports`);
  if (error) return <Failed message={error} />;
  if (!data) return <Loading />;
  const year = data.reports[0]?.dataYear;
  return (
    <>
      <h1>Reports</h1>
      <p className="lede">
        What goes on each state's supply report for {year}, due 31 May {year + 1}: your packaging, added up by the
        categories CAA reports in. We'll go through each one with you before anything is sent to CAA.
      </p>
      <p className="muted">These files use our own columns for now. We'll match CAA's upload template once we have it; the figures won't change.</p>
      {data.reports.map((r) => (
        <section key={r.state} className="report">
          <h2>{STATE_NAMES[r.state]}</h2>
          {r.blockers.length === 0 ? (
            <p className="saved">Nothing left to settle. Ready for us to check with you.</p>
          ) : (
            <div className="note">
              <strong>{r.blockers.length === 1 ? "1 thing" : `${r.blockers.length} things`} to settle first</strong>
              <ul>{r.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          )}
          {r.rows.length > 0 && (
            <table>
              <thead><tr><th>CAA category</th><th>Weight</th><th>Components</th><th>Estimated fee</th></tr></thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.code ?? x.name}>
                    <td>{x.name}{x.code && <><br /><span className="muted">{x.code}</span></>}</td>
                    <td className="num">{num(x.pounds, 1)} lb</td>
                    <td className="num">{num(x.components)}</td>
                    <td className="num">{money(x.fee)}</td>
                  </tr>
                ))}
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="num"><strong>{num(r.totals.pounds, 1)} lb</strong></td>
                  <td className="num"><strong>{num(r.totals.components)}</strong></td>
                  <td className="num"><strong>{money(r.totals.fee)}</strong></td>
                </tr>
              </tbody>
            </table>
          )}
          <p><a href={`/api/app/brands/${brandId}/reports/${r.state.toLowerCase()}/csv`}>Download the {STATE_NAMES[r.state]} file</a></p>
        </section>
      ))}
    </>
  );
}
