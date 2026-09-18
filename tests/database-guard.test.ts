import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assertSafeTestDatabase, checkTestDatabase } from "./support/database-guard";

// Bu dosya sunucuda (NODE_ENV=production) da çalışır ve yeşil kalmalı: guard'ın
// kendi testleri DB'ye yazmaz. Ortamdan gelen NODE_ENV, URL'ye dayalı sebebi
// ("yerel olmayan hedef") NODE_ENV sebebinin arkasına saklamasın diye her test
// NODE_ENV=test ile başlar; üretimi deneyen testler onu açıkça kendisi ayarlar.
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const SECRET = "sup3r-secret-pw";
const url = (host: string, query = "") => `postgresql://rolla:${SECRET}@${host}/rolla${query}`;

/** Yalnızca DATABASE_URL (ve isteğe bağlı NODE_ENV) içeren, process.env'e dokunmayan ortam. */
const env = (databaseUrl: string | undefined, nodeEnv = "test") => ({
  DATABASE_URL: databaseUrl,
  NODE_ENV: nodeEnv,
});

describe("checkTestDatabase — üretim benzeri hedefler reddedilir", () => {
  it("NODE_ENV=production, URL yerel görünse bile reddeder", () => {
    const verdict = checkTestDatabase(env(url("localhost:55432"), "production"));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining("NODE_ENV=production") });
  });

  it("üretimin gerçek biçimi: docker servis adı `db` (uzak IP gibi görünmez ama yerel değildir)", () => {
    const verdict = checkTestDatabase(env(url("db:5432")));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining('host: "db"') });
  });

  it.each([
    ["alan adı", "prod-db.example.com:5432"],
    ["genel IP", "203.0.113.7:5432"],
    ["özel ağ IP'si", "10.0.0.5:5432"],
    ["0.0.0.0", "0.0.0.0:5432"],
    ["localhost'la başlayan yabancı alan adı", "localhost.evil.com:5432"],
    ["localhost'a benzeyen ad", "localhost-prod:5432"],
    ["kısaltılmış IPv4 (127.1)", "127.1:5432"],
  ])("%s reddedilir", (_label, host) => {
    expect(checkTestDatabase(env(url(host))).safe).toBe(false);
  });

  it("`?host=` sorgu parametresi yerel görünen URL'i uzağa yönlendiriyorsa reddeder", () => {
    const verdict = checkTestDatabase(env(url("localhost:5432", "?host=prod-db.example.com")));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining("prod-db.example.com") });
  });

  it("host belirtmeyen URL reddedilir (hedef doğrulanamaz)", () => {
    expect(checkTestDatabase(env(`postgresql:///rolla`)).safe).toBe(false);
  });

  it("DATABASE_URL eksik, boş ya da çözümlenemezse reddeder (kapalı-güvenli)", () => {
    for (const value of [undefined, "", "   ", "bu bir url değil", "postgresql://h1:5432,h2:5432/x"]) {
      expect(checkTestDatabase(env(value)).safe, String(value)).toBe(false);
    }
  });

  it("mesaj kullanıcı adını ve parolayı ASLA içermez, yalnızca host'u", () => {
    for (const value of [url("db:5432"), url("prod.example.com"), "postgresql://rolla:" + SECRET + "@@@"]) {
      const verdict = checkTestDatabase(env(value));
      const reason = verdict.safe ? "" : verdict.reason;

      expect(reason).not.toContain(SECRET);
      expect(reason).not.toContain("rolla:");
    }
  });
});

describe("checkTestDatabase — yerel hedeflere izin verilir", () => {
  it.each([
    ["localhost", "localhost:55432"],
    ["büyük harfli LOCALHOST", "LOCALHOST:55432"],
    ["127.0.0.1", "127.0.0.1:5432"],
    ["IPv6 döngü", "[::1]:5432"],
    ["portsuz localhost", "localhost"],
  ])("%s", (_label, host) => {
    expect(checkTestDatabase(env(url(host)))).toEqual({ safe: true });
  });

  it("unix soketi (`?host=/yol`) yereldir", () => {
    const verdict = checkTestDatabase(env("postgresql:///rolla?host=/var/run/postgresql"));

    expect(verdict).toEqual({ safe: true });
  });

  it("NODE_ENV test/development ve yerel URL: güvenli", () => {
    for (const nodeEnv of ["test", "development"]) {
      expect(checkTestDatabase(env(url("localhost:55432"), nodeEnv))).toEqual({ safe: true });
    }
  });
});

describe("assertSafeTestDatabase", () => {
  it("güvenli değilse sebebini içeren açık bir hata fırlatır", () => {
    expect(() => assertSafeTestDatabase(env(url("db:5432")))).toThrow(
      /DB testi çalışmayı reddetti.*yerel olmayan bir hedefe işaret ediyor \(host: "db"\)/s,
    );
  });

  it("hata mesajı parolayı sızdırmaz", () => {
    let message = "";
    try {
      assertSafeTestDatabase(env(url("db:5432")));
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toBe("");
    expect(message).not.toContain(SECRET);
  });

  it("güvenliyse sessizce döner", () => {
    expect(() => assertSafeTestDatabase(env(url("localhost:55432")))).not.toThrow();
  });

  it("argümansız çağrı gerçek process.env'e bakar", () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    expect(() => assertSafeTestDatabase()).toThrow(/yerel olmayan/);
  });
});

describe("require-local-database — DB testi import edildiği anda reddeder", () => {
  it("üretim benzeri DATABASE_URL verildiğinde import fırlatır: test dosyası hiç çalışmaz", async () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    await expect(import("./support/require-local-database")).rejects.toThrow(
      /DB testi çalışmayı reddetti.*host: "db"/s,
    );
  });

  it("NODE_ENV=production iken de fırlatır", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", url("localhost:55432"));

    await expect(import("./support/require-local-database")).rejects.toThrow(/NODE_ENV=production/);
  });

  it("hata parolayı sızdırmaz", async () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    const error = await import("./support/require-local-database").then(
      () => null,
      (e: Error) => e,
    );

    expect(error).not.toBeNull();
    expect(error!.message).not.toContain(SECRET);
  });

  it("yerel hedefte sessizce yüklenir", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", url("localhost:55432"));

    await expect(import("./support/require-local-database")).resolves.toBeDefined();
  });
});
