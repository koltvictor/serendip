import { Pool, type QueryResultRow } from "pg";

const globalForPg = globalThis as unknown as { serendipPool?: Pool };

export const pool =
  globalForPg.serendipPool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 30_000 });

if (process.env.NODE_ENV !== "production") globalForPg.serendipPool = pool;

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export async function one<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const result = await pool.query<T>(text, params);
  return result.rows[0] ?? null;
}
