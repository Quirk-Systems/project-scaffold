import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";

/**
 * The disposable database for *.db.test.ts files, or null to skip them.
 * Extra settings become Postgres startup parameters: postgres-js passes
 * unknown URL query parameters through to the server.
 */
export function testDatabaseUrl(settings: Record<string, string> = {}) {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) return null;
  const url = new URL(base);
  for (const [key, value] of Object.entries(settings)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/** Bring the schema up to date and empty the Quirk tables. */
export async function resetQuirkSchema() {
  const { db } = await import("@/lib/db");
  await migrate(db, { migrationsFolder: "./drizzle" });
  await db.execute(
    sql`truncate quirk_assets, quirk_offers, users restart identity cascade`,
  );
  return db;
}
