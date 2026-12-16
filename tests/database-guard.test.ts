import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assertSafeTestDatabase, checkTestDatabase } from "./support/database-guard";

// This file must also run and pass on the server (NODE_ENV=production): the
// guard's own unit tests do not write to the DB. Each test starts with
// NODE_ENV=test so an ambient NODE_ENV does not hide URL-based failures
// ("non-local target") behind the NODE_ENV check; tests for production set it
// explicitly.
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const SECRET = "sup3r-secret-pw";
const url = (host: string, query = "") => `postgresql://rolla:${SECRET}@${host}/rolla${query}`;

/** Environment containing only DATABASE_URL (and optional NODE_ENV) without touching process.env. */
const env = (databaseUrl: string | undefined, nodeEnv = "test") => ({
  DATABASE_URL: databaseUrl,
  NODE_ENV: nodeEnv,
});

describe("checkTestDatabase — production-like targets are rejected", () => {
  it("rejects NODE_ENV=production even if the URL looks local", () => {
    const verdict = checkTestDatabase(env(url("localhost:55432"), "production"));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining("NODE_ENV=production") });
  });

  it("rejects real production shape: docker service name `db` (does not look like a remote IP, still not local)", () => {
    const verdict = checkTestDatabase(env(url("db:5432")));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining('host: "db"') });
  });

  it.each([
    ["domain name", "prod-db.example.com:5432"],
    ["public IP", "203.0.113.7:5432"],
    ["private network IP", "10.0.0.5:5432"],
    ["0.0.0.0", "0.0.0.0:5432"],
    ["foreign domain starting with localhost", "localhost.evil.com:5432"],
    ["localhost-like hostname", "localhost-prod:5432"],
    ["shortened IPv4 (127.1)", "127.1:5432"],
  ])("rejects %s", (_label, host) => {
    expect(checkTestDatabase(env(url(host))).safe).toBe(false);
  });

  it("rejects when `?host=` query parameter redirects a local-looking URL to a remote host", () => {
    const verdict = checkTestDatabase(env(url("localhost:5432", "?host=prod-db.example.com")));

    expect(verdict.safe).toBe(false);
    expect(verdict).toMatchObject({ reason: expect.stringContaining("prod-db.example.com") });
  });

  it("rejects a URL with no host (target cannot be verified)", () => {
    expect(checkTestDatabase(env(`postgresql:///rolla`)).safe).toBe(false);
  });

  it("rejects missing, empty, or unparseable DATABASE_URL (fail-closed)", () => {
    for (const value of [undefined, "", "   ", "not a url", "postgresql://h1:5432,h2:5432/x"]) {
      expect(checkTestDatabase(env(value)).safe, String(value)).toBe(false);
    }
  });

  it("NEVER includes username or password in the reason, only the host", () => {
    for (const value of [url("db:5432"), url("prod.example.com"), "postgresql://rolla:" + SECRET + "@@@"]) {
      const verdict = checkTestDatabase(env(value));
      const reason = verdict.safe ? "" : verdict.reason;

      expect(reason).not.toContain(SECRET);
      expect(reason).not.toContain("rolla:");
    }
  });
});

describe("checkTestDatabase — local targets are allowed", () => {
  it.each([
    ["localhost", "localhost:55432"],
    ["uppercase LOCALHOST", "LOCALHOST:55432"],
    ["127.0.0.1", "127.0.0.1:5432"],
    ["IPv6 loopback", "[::1]:5432"],
    ["localhost without port", "localhost"],
  ])("allows %s", (_label, host) => {
    expect(checkTestDatabase(env(url(host)))).toEqual({ safe: true });
  });

  it("allows Unix socket (`?host=/path`)", () => {
    const verdict = checkTestDatabase(env("postgresql:///rolla?host=/var/run/postgresql"));

    expect(verdict).toEqual({ safe: true });
  });

  it("allows NODE_ENV test/development with a local URL", () => {
    for (const nodeEnv of ["test", "development"]) {
      expect(checkTestDatabase(env(url("localhost:55432"), nodeEnv))).toEqual({ safe: true });
    }
  });
});

describe("assertSafeTestDatabase", () => {
  it("throws a clear error with the reason when unsafe", () => {
    expect(() => assertSafeTestDatabase(env(url("db:5432")))).toThrow(
      /DB test refused to run.*non-local target \(host: "db"\)/s,
    );
  });

  it("does not leak the password in the error message", () => {
    let message = "";
    try {
      assertSafeTestDatabase(env(url("db:5432")));
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toBe("");
    expect(message).not.toContain(SECRET);
  });

  it("returns silently when safe", () => {
    expect(() => assertSafeTestDatabase(env(url("localhost:55432")))).not.toThrow();
  });

  it("reads real process.env when called with no arguments", () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    expect(() => assertSafeTestDatabase()).toThrow(/non-local target/);
  });
});

describe("require-local-database — rejects on import", () => {
  it("throws on import given a production-like DATABASE_URL: test file never runs", async () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    await expect(import("./support/require-local-database")).rejects.toThrow(
      /DB test refused to run.*host: "db"/s,
    );
  });

  it("also throws when NODE_ENV=production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", url("localhost:55432"));

    await expect(import("./support/require-local-database")).rejects.toThrow(/NODE_ENV=production/);
  });

  it("does not leak the password", async () => {
    vi.stubEnv("DATABASE_URL", url("db:5432"));

    const error = await import("./support/require-local-database").then(
      () => null,
      (e: Error) => e,
    );

    expect(error).not.toBeNull();
    expect(error!.message).not.toContain(SECRET);
  });

  it("loads silently on a local target", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", url("localhost:55432"));

    await expect(import("./support/require-local-database")).resolves.toBeDefined();
  });
});
