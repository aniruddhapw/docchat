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
