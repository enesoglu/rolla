// Touches the DB: refuses to run unless the target is local and NODE_ENV !== "production".
// Must precede the first import that touches the DB (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { describe, expect, it } from "vitest";

import { gameAnswers } from "../db/schema";
import { createDb, db } from "./db";

describe("lib/db", () => {
  it("returns a db instance when DATABASE_URL is set", () => {
    expect(db).toBeDefined();
  });

  it("uses a migrated throwaway database for the test suite", async () => {
    const target = new URL(process.env.DATABASE_URL!);
    expect(target.pathname).toMatch(/^\/rolla_pilot_suite_\d+_[0-9a-f]{8}$/);
    expect(await db.select({ snapshot: gameAnswers.questionSnapshot }).from(gameAnswers).limit(0)).toEqual([]);
  });

  it("throws a clear error when DATABASE_URL is missing", () => {
    expect(() => createDb(undefined)).toThrow("DATABASE_URL");
  });
});
