/**
 * FIRST import of every test file that writes to the DB:
 *
 *   import "../tests/support/require-local-database";
 *
 * Side-effect module: runs the guard on import, throws if unsafe, and fails
 * the test file before anything else runs. Must come first — ES modules are
 * evaluated in import order, so the target is verified before `lib/db` (and
 * anything that uses it) is loaded. The guard logic lives in database-guard.ts;
 * tests/db-test-guard.test.ts enforces that every DB test imports this first.
 *
 * `dotenv/config`: loads DATABASE_URL from .env the same way lib/db.ts reads
 * it (does not overwrite variables that are already set).
 */
import "dotenv/config";

import { assertSafeTestDatabase } from "./database-guard";

assertSafeTestDatabase();
