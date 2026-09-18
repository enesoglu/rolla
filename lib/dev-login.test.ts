import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sessions, users } from "../db/schema";
import { db } from "./db";
import { createDevSession, isDevLoginEnabled } from "./dev-login";

const DEV_LOGIN_EMAIL = "dev@localhost";

async function cleanupDevUser() {
  const [devUser] = await db.select().from(users).where(eq(users.email, DEV_LOGIN_EMAIL)).limit(1);
  if (devUser) {
    await db.delete(sessions).where(eq(sessions.userId, devUser.id));
    await db.delete(users).where(eq(users.id, devUser.id));
  }
}

describe("lib/dev-login", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await cleanupDevUser();
  });

  it("ALLOW_DEV_LOGIN tanımsızken reddeder, oturum açılmaz", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", undefined);

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession()).rejects.toThrow();

    const [devUser] = await db.select().from(users).where(eq(users.email, DEV_LOGIN_EMAIL)).limit(1);
    expect(devUser).toBeUndefined();
  });

  it("production'da ALLOW_DEV_LOGIN=1 olsa bile reddeder", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession()).rejects.toThrow();
  });

  it("ikisi de sağlandığında gerçek bir oturum satırı oluşturur, rol 'user'dır", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    expect(isDevLoginEnabled()).toBe(true);

    const { sessionToken, expires } = await createDevSession();
    expect(expires.getTime()).toBeGreaterThan(Date.now());

    // auth() next/headers'a bağımlı, düz testte çağrılamıyor — auth()'un
    // database stratejisinde birebir kullandığı adapter sorgusuyla doğrula.
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.sessionToken, sessionToken))
      .limit(1);
    expect(row).toBeDefined();

    const [user] = await db.select().from(users).where(eq(users.id, row!.userId)).limit(1);
    expect(user?.email).toBe(DEV_LOGIN_EMAIL);
    expect(user?.role).toBe("user");
  });
});
