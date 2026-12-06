import fs from "node:fs";
import path from "node:path";

function applyEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    return;
  }
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    // First file wins for a key (callers load package .env before root).
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

/**
 * Load `.env` if present (no dotenv dependency) — same habit as WS-BOT.
 * Also walks up a few parents so starting from `packages/local-agent`
 * still picks up the monorepo root `.env`.
 */
export function loadDotEnv(cwd = process.cwd()): void {
  const candidates: string[] = [];
  let dir = path.resolve(cwd);
  for (let i = 0; i < 5; i += 1) {
    candidates.push(path.join(dir, ".env"));
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  // Prefer nearer files first so package-local overrides root.
  for (const filePath of candidates) {
    applyEnvFile(filePath);
  }
}
