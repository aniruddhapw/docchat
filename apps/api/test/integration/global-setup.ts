import pg from "pg";
import type { TestProject } from "vitest/node";

/** Recreate the test database and apply migrations before the integration tests run. */
export default async function setup(project: TestProject) {
  const url = new URL(project.config.provide.TEST_DATABASE_URL as string);
  const dbName = url.pathname.slice(1);
  if (!dbName.endsWith("_test")) throw new Error(`Refusing to reset ${dbName}: test database names must end in _test`);

  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`Integration tests need Postgres at ${url.host}. Start it with: npm run db:up\n${String(err)}`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();

  process.env.DATABASE_URL = url.toString();
  process.env.OPENAI_API_KEY ??= "test-key-never-sent";
  const { migrate } = await import("../../src/db/migrate.js");
  const { pool } = await import("../../src/db/pool.js");
  await migrate(() => {});
  await pool.end();
}

declare module "vitest" {
  export interface ProvidedContext {
    TEST_DATABASE_URL: string;
  }
}
