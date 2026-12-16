import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit configuration.
 *
 * Run from the project root (not inside db/):
 *   npx drizzle-kit generate   -> generates SQL under db/migrations/ (no DB required)
 *   npx drizzle-kit migrate    -> applies migrations (requires live DB)
 *   npx drizzle-kit studio     -> browser table explorer
 *
 * `generate` does not need DATABASE_URL; it generates SQL from the schema.
 * Only `migrate`, `push`, and `studio` require a live connection.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
