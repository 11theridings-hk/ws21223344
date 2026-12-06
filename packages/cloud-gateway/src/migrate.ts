import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Apply idempotent init.sql (safe for Railway Postgres cold start). */
export async function migrateSchema(pool: Pool): Promise<void> {
  const sqlPath = path.resolve(here, "../sql/init.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  await pool.query(sql);
}
