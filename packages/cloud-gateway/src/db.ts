import pg from "pg";

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getPool(databaseUrl: string | undefined): pg.Pool | null {
  if (!databaseUrl) {
    return null;
  }
  if (!pool) {
    pool = new Pool({ connectionString: databaseUrl });
  }
  return pool;
}

export async function checkDatabase(
  databaseUrl: string | undefined,
): Promise<boolean> {
  const p = getPool(databaseUrl);
  if (!p) {
    return false;
  }
  try {
    await p.query("select 1");
    return true;
  } catch {
    return false;
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
