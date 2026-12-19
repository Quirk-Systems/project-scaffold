import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Integration tests against a real Postgres with pgvector, e.g. the compose
// `db` service or CI's e2e database:
//   TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres bun run test:db
// Each file migrates the database itself and may truncate Quirk tables, so
// point it at a disposable database only.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts"],
    // One file at a time: they share one database.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
