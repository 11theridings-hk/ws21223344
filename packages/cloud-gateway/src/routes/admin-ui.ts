import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { Router } from "express";

// Compiled to dist/routes/*.js (or run from src/routes via tsx) → package root is ../..
const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "../..");
const adminRoot = path.join(packageRoot, "public", "admin");

export function createAdminUiRouter(): Router {
  const router = Router();

  router.get(["/admin", "/admin/"], (_req, res) => {
    const index = path.join(adminRoot, "index.html");
    if (!fs.existsSync(index)) {
      res.status(500).type("text").send("admin UI missing");
      return;
    }
    res.sendFile(index);
  });

  router.use(
    "/admin",
    express.static(adminRoot, {
      index: false,
      fallthrough: true,
      etag: true,
      maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
    }),
  );

  return router;
}

export function adminUiPath(): string {
  return adminRoot;
}
