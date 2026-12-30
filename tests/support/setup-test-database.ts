import { checkTestDatabase } from "./database-guard";
import { createThrowawayDatabase } from "./throwaway-db";

export default async function setupTestDatabase() {
  const base = process.env.DATABASE_URL;
  // Pure tests can run without a safe URL. Database tests still enforce their guard.
  if (!base || !checkTestDatabase().safe) return;

  const database = await createThrowawayDatabase("suite");
  process.env.DATABASE_URL = database.url;

  return async () => {
    process.env.DATABASE_URL = base;
    await database.drop();
  };
}
