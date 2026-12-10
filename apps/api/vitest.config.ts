import { defineConfig } from "vitest/config";

// Integration tests run the real Express app and SQL against a throwaway database
// (docchat_test, recreated on every run). OpenAI is mocked, so they cost nothing.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://docchat:docchat@localhost:5433/docchat_test";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/*.test.ts"] } },
      {
        test: {
          name: "integration",
          include: ["test/integration/*.test.ts"],
          globalSetup: ["test/integration/global-setup.ts"],
          setupFiles: ["test/integration/mocks.ts"],
          provide: { TEST_DATABASE_URL },
          env: {
            NODE_ENV: "test",
            DATABASE_URL: TEST_DATABASE_URL,
            OPENAI_API_KEY: "test-key-never-sent",
            // Small limits so the limit tests run quickly.
            MAX_UPLOAD_MB: "1",
            MAX_DOCUMENTS_PER_USER: "5",
            MAX_STORAGE_MB_PER_USER: "2",
            MAX_QUESTIONS_PER_DAY: "30",
          },
          // One database, so run files one after another.
          fileParallelism: false,
          testTimeout: 20_000,
        },
      },
    ],
  },
});
