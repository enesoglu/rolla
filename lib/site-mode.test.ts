// Touches the database: the guard must come before the first import that does.
import "../tests/support/require-local-database";
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { siteSettings } from "../db/schema";
import { cleanupFixtures, createUser, warmPool } from "../tests/support/db-fixtures";
import { db } from "./db";
import { getSiteMode, isSiteMode, setSiteMode, tripFuse } from "./site-mode";

beforeAll(warmPool);

// Every test uses its own settings key: the real "site" row is shared by
// every test file running in parallel and by the local app.
const keys: string[] = [];
function freshKey(): string {
  const key = `test-${randomUUID()}`;
  keys.push(key);
  return key;
}

const savedEnv = process.env.ROLLA_SITE_MODE;
afterEach(async () => {
  if (savedEnv === undefined) delete process.env.ROLLA_SITE_MODE;
  else process.env.ROLLA_SITE_MODE = savedEnv;
  for (const key of keys.splice(0)) {
    await db.delete(siteSettings).where(eq(siteSettings.key, key));
  }
  await cleanupFixtures();
});

describe("site mode", () => {
  it("is login with source default when no row exists", async () => {
    delete process.env.ROLLA_SITE_MODE;
    const state = await getSiteMode(freshKey());
    expect(state).toMatchObject({ mode: "login", source: "default", changedBy: null });
  });

  it("returns what was set, with who and why", async () => {
    delete process.env.ROLLA_SITE_MODE;
    const key = freshKey();
    const userId = await createUser();
    await setSiteMode("open", userId, "test", key);
    const state = await getSiteMode(key);
    expect(state).toMatchObject({ mode: "open", source: "db", changedBy: userId, reason: "test" });
    expect(state.changedAt).toBeInstanceOf(Date);
  });

  it("lets the env override win over the stored mode", async () => {
    const key = freshKey();
    await setSiteMode("open", null, "test", key);
    process.env.ROLLA_SITE_MODE = "closed";
    expect(await getSiteMode(key)).toMatchObject({ mode: "closed", source: "env" });
  });

  it("ignores an unknown env value", async () => {
    const key = freshKey();
    await setSiteMode("open", null, "test", key);
    process.env.ROLLA_SITE_MODE = "banana";
    expect(await getSiteMode(key)).toMatchObject({ mode: "open", source: "db" });
  });

  it("trips the fuse only from open", async () => {
    delete process.env.ROLLA_SITE_MODE;
    const key = freshKey();
    await setSiteMode("closed", null, "test", key);
    expect(await tripFuse("overload", key)).toBe(false);
    expect((await getSiteMode(key)).mode).toBe("closed");
  });

  it("changes the mode once when two trips race", async () => {
    delete process.env.ROLLA_SITE_MODE;
    const key = freshKey();
    const userId = await createUser();
    await setSiteMode("open", userId, "test", key);
    const results = await Promise.all([tripFuse("a", key), tripFuse("b", key)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const state = await getSiteMode(key);
    expect(state).toMatchObject({ mode: "login", changedBy: null });
    expect(["a", "b"]).toContain(state.reason);
  });

  it("recognises only the three modes", () => {
    expect(["open", "login", "closed"].every(isSiteMode)).toBe(true);
    expect(isSiteMode("Open")).toBe(false);
    expect(isSiteMode(undefined)).toBe(false);
  });
});
