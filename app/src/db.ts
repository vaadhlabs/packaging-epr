import pg from "pg";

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
