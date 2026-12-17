// The worker has one job during the test: start the three-week clock on every
// spec request and flag the ones suppliers haven't answered, so we know whom
// to chase. The test's pass mark is specs back within three weeks.
import { pool } from "./db.ts";

const everySeconds = Number(process.env.WORKER_INTERVAL_SECONDS ?? 600);
const overdueDays = Number(process.env.SPEC_OVERDUE_DAYS ?? 21);
let stopping = false;

async function flagOverdue() {
  const r = await pool.query(
    `update spec_requests r set overdue_at = now()
       from brands b, suppliers s
      where b.id = r.brand_id and s.id = r.supplier_id
        and r.answered_at is null and r.overdue_at is null
        and r.sent_at < now() - make_interval(days => $1)
      returning b.name as brand, s.name as supplier, s.contact_email, r.sent_at`,
    [overdueDays],
  );
  for (const row of r.rows) {
    const days = Math.floor((Date.now() - row.sent_at.getTime()) / 86_400_000);
    console.log(`worker: ${row.supplier} hasn't sent specs for ${row.brand} in ${days} days. Chase ${row.contact_email ?? "them"}.`);
  }
  const open = await pool.query(
    "select count(*)::int as open, count(overdue_at)::int as overdue from spec_requests where answered_at is null",
  );
  console.log(`worker: ${open.rows[0].open} spec requests open, ${open.rows[0].overdue} past ${overdueDays} days`);
}

async function loop() {
  while (!stopping) {
    try {
      await flagOverdue();
    } catch (err) {
      console.error("worker: check failed, trying again next round", err);
    }
    await new Promise((r) => setTimeout(r, everySeconds * 1000));
  }
}

const stop = async () => { stopping = true; await pool.end(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
console.log(`worker: checking spec requests every ${everySeconds}s`);
await loop();
