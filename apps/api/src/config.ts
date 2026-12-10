import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  // Number of proxy hops to trust for client IPs (Next.js proxy, platform LB).
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // Secure cookies need HTTPS. Defaults to on in production; the local Docker
  // setup serves plain HTTP, so it turns this off explicitly.
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required (see .env.example)"),
  OPENAI_CHAT_MODEL: z.string().default("gpt-5.4-mini"),
  OPENAI_FAST_MODEL: z.string().default("gpt-5.4-nano"),
  // Must produce 1536-dimension vectors to match the chunks.embedding column.
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(25),
  MAX_DOCUMENTS_PER_USER: z.coerce.number().int().positive().default(200),
  // Total file storage per user, across all documents and versions.
  MAX_STORAGE_MB_PER_USER: z.coerce.number().positive().default(1000),
  // Caps model spend per account; the per-minute limit only stops bursts.
  MAX_QUESTIONS_PER_DAY: z.coerce.number().int().positive().default(300),
});

export type Config = z.infer<typeof envSchema> & { cookieSecure: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n  ${issues.join("\n  ")}`);
  }
  const env_ = parsed.data;
  return {
    ...env_,
    cookieSecure: env_.COOKIE_SECURE ? env_.COOKIE_SECURE === "true" : env_.NODE_ENV === "production",
  };
}

export const config = loadConfig();
