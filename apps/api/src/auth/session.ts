import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { HttpError } from "../lib/errors.js";

export const SESSION_COOKIE = "sid";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface AuthedUser {
  id: string;
  email: string;
  createdAt: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthedUser;
  }
}

export async function createSession(res: Response, userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const ttlMs = config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  await pool.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()", [userId]);
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 millisecond')",
    [hashToken(token), userId, ttlMs],
  );
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    // Lax blocks the cookie on cross-site POSTs, which is our CSRF defence:
    // the browser only ever talks to the API through the same-origin Next.js proxy.
    sameSite: "lax",
    secure: config.cookieSecure,
    maxAge: ttlMs,
    path: "/",
  });
}

export async function destroySession(req: Request, res: Response): Promise<void> {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") {
    await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  }
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Attaches req.user when a valid session cookie is present. Never rejects. */
export async function loadUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || token.length === 0) return next();
  const { rows } = await pool.query<{ id: string; email: string; created_at: Date }>(
    `SELECT u.id, u.email, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (row) req.user = { id: row.id, email: row.email, createdAt: row.created_at.toISOString() };
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw new HttpError(401, "Not signed in");
  next();
}

/** Returns the signed-in user; only call behind requireUser. */
export function currentUser(req: Request): AuthedUser {
  if (!req.user) throw new HttpError(401, "Not signed in");
  return req.user;
}
