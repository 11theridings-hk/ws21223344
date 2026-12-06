import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "./config.js";
import { ADMIN_COOKIE, parseCookies } from "./cookies.js";
import { hashToken, safeEqual } from "./crypto.js";
import { HttpError } from "./errors.js";
import { requirePool } from "./require-db.js";
import { getProjectByTokenHash } from "./repos/projects.js";
import type { ProjectRow } from "./types-db.js";

export type AuthedRequest = Request & {
  project?: ProjectRow;
};

function bearerToken(req: Request): string | null {
  const header = req.header("authorization");
  if (!header) {
    return null;
  }
  const [scheme, token] = header.split(" ");
  if (!scheme || !token || scheme.toLowerCase() !== "bearer") {
    return null;
  }
  return token.trim();
}

export function readAdminCredential(req: Request): string | null {
  const fromHeader =
    bearerToken(req) ?? req.header("x-admin-key") ?? null;
  if (fromHeader) {
    return fromHeader;
  }
  const cookies = parseCookies(req);
  return cookies[ADMIN_COOKIE] ?? null;
}

export function requireAdmin(config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = readAdminCredential(req);
    if (!token || !safeEqual(token, config.adminApiKey)) {
      next(new HttpError(401, "unauthorized", "Invalid admin credentials"));
      return;
    }
    next();
  };
}

export function requireAgent(config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token || !safeEqual(token, config.agentToken)) {
      next(new HttpError(401, "unauthorized", "Invalid agent token"));
      return;
    }
    next();
  };
}

export function requireProject(config: AppConfig) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      const token = bearerToken(req);
      if (!token) {
        throw new HttpError(401, "unauthorized", "Missing project token");
      }
      const pool = requirePool(config.databaseUrl);
      const project = await getProjectByTokenHash(pool, hashToken(token));
      if (!project) {
        throw new HttpError(401, "unauthorized", "Invalid project token");
      }
      if (project.status === "paused") {
        throw new HttpError(403, "project_paused", "Project is paused");
      }
      req.project = project;
      next();
    } catch (err) {
      next(err);
    }
  };
}
