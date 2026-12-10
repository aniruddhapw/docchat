import { Router } from "express";
import rateLimit from "express-rate-limit";
import { credentialsSchema, type PublicUser } from "shared";
import { createSession, currentUser, destroySession, requireUser } from "../auth/session.js";
import { getDummyHash, hashPassword, verifyPassword } from "../auth/password.js";
import { pool } from "../db/pool.js";
import { HttpError } from "../lib/errors.js";

export const authRouter = Router();

// Slows password guessing; counted per client IP.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes." },
});

authRouter.post("/signup", authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const passwordHash = await hashPassword(password);
  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO NOTHING RETURNING id, created_at`,
    [email, passwordHash],
  );
  const row = rows[0];
  if (!row) throw new HttpError(409, "An account with this email already exists");
  await createSession(res, row.id);
  const user: PublicUser = { id: row.id, email, createdAt: row.created_at.toISOString() };
  res.status(201).json({ user });
});

authRouter.post("/login", authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const { rows } = await pool.query<{ id: string; password_hash: string; created_at: Date }>(
    "SELECT id, password_hash, created_at FROM users WHERE email = $1",
    [email],
  );
  const row = rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? (await getDummyHash()));
  if (!row || !ok) throw new HttpError(401, "Incorrect email or password");
  await createSession(res, row.id);
  const user: PublicUser = { id: row.id, email, createdAt: row.created_at.toISOString() };
  res.json({ user });
});

authRouter.post("/logout", async (req, res) => {
  await destroySession(req, res);
  res.status(204).end();
});

authRouter.get("/me", requireUser, (req, res) => {
  const user: PublicUser = currentUser(req);
  res.json({ user });
});
