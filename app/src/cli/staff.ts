// Adds one of us as staff, who can see and work on every brand. Staff are
// only ever added here, never from the screens.
//   docker compose exec web npm run staff -- --email you@yourdomain.com --name "Your Name"
//   docker compose exec web npm run staff -- --email you@yourdomain.com --remove
// --remove takes staff access away and signs them out everywhere.
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { normaliseEmail } from "../auth/tokens.ts";
import { commandLineActor, record } from "../audit.ts";

const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" }, remove: { type: "boolean", default: false } } });
const email = normaliseEmail(values.email);
if (!email) {
  console.error('Usage: npm run staff -- --email you@yourdomain.com [--name "Your Name"] [--remove]');
  process.exit(1);
}

if (values.remove) {
  const r = await pool.query("update users set is_staff = false where email = $1 and is_staff returning id", [email]);
  if (r.rowCount) {
    await pool.query("update sessions set ended_at = now() where user_id = $1 and ended_at is null", [r.rows[0].id]);
    await record(pool, commandLineActor(), { action: "staff_removed", summary: `${email} is no longer staff, and was signed out everywhere` });
  }
  console.log(r.rowCount ? `${email} is no longer staff, and is signed out everywhere.` : `${email} wasn't staff.`);
} else {
  await pool.query(
    `insert into users (email, name, is_staff) values ($1, $2, true)
     on conflict (email) do update set is_staff = true, name = coalesce(excluded.name, users.name)`,
    [email, values.name?.trim() || null],
  );
  await record(pool, commandLineActor(), { action: "staff_added", summary: `${email} is staff` });
  console.log(`${email} is staff. Sign in at /sign-in with that address.`);
}
await pool.end();
