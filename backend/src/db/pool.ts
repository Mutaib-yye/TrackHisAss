import pg from "pg";

let pool: pg.Pool | null = null;

export function getPool(url = process.env.DATABASE_URL): pg.Pool {
  if (!pool) {
    if (!url) throw new Error("DATABASE_URL is not set");
    pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX || 10) });
  }
  return pool;
}

export async function closePool() {
  if (pool) await pool.end();
  pool = null;
}
