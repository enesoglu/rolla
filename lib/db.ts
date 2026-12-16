/**
 * Shared Drizzle/pg Pool connection across the app.
 * `db/seed.ts` opens its own Pool intentionally and stays separate.
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export function createDb(connectionString: string | undefined) {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set — check your .env file.");
  }
  return drizzle(new Pool({ connectionString }));
}

export const db = createDb(process.env.DATABASE_URL);
