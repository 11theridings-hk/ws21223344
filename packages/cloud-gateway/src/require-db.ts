import type { Pool } from "pg";
import { getPool } from "./db.js";
import { HttpError } from "./errors.js";

export function requirePool(databaseUrl: string | undefined): Pool {
  const pool = getPool(databaseUrl);
  if (!pool) {
    throw new HttpError(
      503,
      "database_unavailable",
      "DATABASE_URL is missing — on Railway use Variables → Add Reference → Postgres DATABASE_URL",
    );
  }
  return pool;
}
