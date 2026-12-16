// Touches the DB: refuses to run unless the target is local and NODE_ENV !== "production".
// Must precede the first import that touches the DB (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sessions, users } from "../db/schema";
import { db } from "./db";
import { createDevSession, isDevLoginEnabled } from "./dev-login";

/**
 * Each test generates a disposable email and cleans up ONLY that user, leaving
 * `dev@localhost` and its gameplay telemetry untouched.
 */
function uniqueTestEmail(): string {
  return `dev-test-${randomUUID()}@localhost`;
}

async function cleanupTestUser(email: string) {
  const [testUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (testUser) {
    await db.delete(sessions).where(eq(sessions.userId, testUser.id));
    await db.delete(users).where(eq(users.id, testUser.id));
  }
}

describe("lib/dev-login", () => {
  let testEmail: string;

  afterEach(async () => {
    vi.unstubAllEnvs();
    await cleanupTestUser(testEmail);
  });

  it("rejects when ALLOW_DEV_LOGIN is unset and creates no user or session", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", undefined);

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession(testEmail)).rejects.toThrow();

    const [user] = await db.select().from(users).where(eq(users.email, testEmail)).limit(1);
    expect(user).toBeUndefined();
  });

  it("rejects in production even when ALLOW_DEV_LOGIN=1", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession(testEmail)).rejects.toThrow();
  });

  it("creates a real session row with role 'user' when both flags are enabled", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    expect(isDevLoginEnabled()).toBe(true);

    const { sessionToken, expires } = await createDevSession(testEmail);
    expect(expires.getTime()).toBeGreaterThan(Date.now());

    // `auth()` depends on next/headers and cannot run in plain tests; verify
    // using the exact table query Auth.js's database strategy reads.
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.sessionToken, sessionToken))
      .limit(1);
    expect(row).toBeDefined();

    const [user] = await db.select().from(users).where(eq(users.id, row!.userId)).limit(1);
    expect(user?.email).toBe(testEmail);
    expect(user?.role).toBe("user");
  });
});
