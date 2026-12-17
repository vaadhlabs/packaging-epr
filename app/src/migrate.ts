// Applies migrations/*.sql in name order, once each. No framework: the files
// are plain SQL and the applied list lives in schema_migrations.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool, withTransaction } from "./db.ts";

const dir = fileURLToPath(new URL("../migrations/", import.meta.url));

await pool.query(
  "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
);
const applied = new Set(
  (await pool.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
);

for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
  if (applied.has(name)) continue;
  const sql = await readFile(dir + name, "utf8");
  await withTransaction(async (c) => {
    await c.query(sql);
    await c.query("insert into schema_migrations (name) values ($1)", [name]);
  });
  console.log(`migrate: applied ${name}`);
}
await pool.end();
