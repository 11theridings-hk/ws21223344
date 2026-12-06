import pg from "pg";

const { Pool } = pg;

let pool: pg.Pool | null = null;

function shouldUseSsl(databaseUrl: string): boolean | { rejectUnauthorized: boolean } {
  if (
    databaseUrl.includes("localhost") ||
    databaseUrl.includes("127.0.0.1")
  ) {
    return false;
  }
  // Railway / managed Postgres typically require TLS
  if (
    process.env.PGSSLMODE === "disable" ||
    process.env.DATABASE_SSL === "false"
  ) {
    return false;
  }
  return { rejectUnauthorized: false };
}

export function getPool(databaseUrl: string | undefined): pg.Pool | null {
  if (!databaseUrl?.trim()) {
    return null;
  }
  if (!pool) {
    const ssl = shouldUseSsl(databaseUrl);
    pool = new Pool({
      connectionString: databaseUrl,
      ...(ssl ? { ssl } : {}),
    });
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
