// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sessions, users } from "../db/schema";
import { db } from "./db";
import { createDevSession, isDevLoginEnabled } from "./dev-login";

/**
 * Her test kendi tek kullanımlık e-postasını üretir ve SADECE onu temizler.
 * Gerçek `dev@localhost` hesabı (ve ona bağlı game_sessions/question_stats/
 * rejected_answers gibi oynanış telemetrisi) bu
 * testlerin hiçbirinde adı bile geçmiyor, dolayısıyla dokunulamaz.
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

  it("ALLOW_DEV_LOGIN tanımsızken reddeder, oturum açılmaz", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", undefined);

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession(testEmail)).rejects.toThrow();

    const [user] = await db.select().from(users).where(eq(users.email, testEmail)).limit(1);
    expect(user).toBeUndefined();
  });

  it("production'da ALLOW_DEV_LOGIN=1 olsa bile reddeder", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");

    expect(isDevLoginEnabled()).toBe(false);
    await expect(createDevSession(testEmail)).rejects.toThrow();
  });

  it("ikisi de sağlandığında gerçek bir oturum satırı oluşturur, rol 'user'dır", async () => {
    testEmail = uniqueTestEmail();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    expect(isDevLoginEnabled()).toBe(true);

    const { sessionToken, expires } = await createDevSession(testEmail);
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
    expect(user?.email).toBe(testEmail);
    expect(user?.role).toBe("user");
  });
});
