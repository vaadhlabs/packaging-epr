import pg from "pg";

// Dates stay "2026-10-01" strings. Turned into a Date they land on local
// midnight, and a machine east of UTC prints the day before.
pg.types.setTypeParser(1082, (v) => v);

const connectionString =
  process.env.DATABASE_URL ?? "postgres://epr:epr@localhost:5432/epr";

export const pool = new pg.Pool({ connectionString, max: 5 });

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
