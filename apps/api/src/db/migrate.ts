import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, withTransaction } from "./pool.js";

// Resolves to apps/api/migrations from both src/db (tsx) and dist/db (node).
const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");

/** Apply pending .sql migrations in filename order. Each runs in its own transaction. */
export async function migrate(log: (msg: string) => void = console.log): Promise<void> {
  // Advisory lock so two API instances starting together don't race.
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(728311)");
    await lockClient.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await lockClient.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((r) => r.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      await withTransaction(async (client) => {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      });
      log(`migrated: ${file}`);
    }
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock(728311)");
    lockClient.release();
  }
}

// Allow `npm run migrate`.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
