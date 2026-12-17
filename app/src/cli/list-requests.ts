// Lists every spec request with how long it has been open. This is the tally
// the test is judged on: specs back for 70% of the first five brands' items
// within three weeks.
import { pool } from "../db.ts";

const r = await pool.query(
  `select b.name as brand, s.name as supplier, cardinality(r.items) as items, r.sent_at, r.answered_at, r.overdue_at,
          (select count(*)::int from components c where c.request_id = r.id) as components
     from spec_requests r join brands b on b.id = r.brand_id join suppliers s on s.id = r.supplier_id
    order by b.name, r.sent_at`,
);
const day = 86_400_000;
for (const row of r.rows) {
  const status = row.answered_at
    ? `answered in ${Math.round((row.answered_at - row.sent_at) / day)} days, ${row.components} of ${row.items} items`
    : `open ${Math.floor((Date.now() - row.sent_at) / day)} days${row.overdue_at ? ", overdue" : ""}`;
  console.log(`${row.brand.padEnd(26)} ${row.supplier.padEnd(24)} ${status}`);
}
await pool.end();
