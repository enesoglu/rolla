// Touches the DB: refuses to run unless the target is local and NODE_ENV !== "production".
// Must precede the first import that touches the DB (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { describe, expect, it } from "vitest";

import { createDb, db } from "./db";

describe("lib/db", () => {
  it("returns a db instance when DATABASE_URL is set", () => {
    expect(db).toBeDefined();
  });

  it("throws a clear error when DATABASE_URL is missing", () => {
    expect(() => createDb(undefined)).toThrow("DATABASE_URL");
  });
});
