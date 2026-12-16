/**
 * The single place that stops DB-writing tests from running against a
 * PRODUCTION database. Tests use DATABASE_URL from `.env` and insert/delete
 * real rows; running `npm test` on a server could pollute live data.
 *
 * Allowlist, NOT a blocklist: only targets explicitly known to be local are
 * permitted; everything else (unknown host, unparseable URL, missing variable)
 * is rejected. Production's DATABASE_URL uses a docker service name (`db`) —
 * it does not look like a remote IP, so a "reject if remote" rule would miss
 * that exact case.
 *
 * Messages NEVER include the username or password, only the host.
 */

export type GuardVerdict = { safe: true } | { safe: false; reason: string };

type Env = Readonly<Record<string, string | undefined>>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const WHY =
  "These tests insert and delete real rows; they only run against a local " +
  "(localhost) development database.";

/** A Unix socket path (`?host=/var/run/postgresql`) is local. */
function isLocalHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return LOCAL_HOSTS.has(normalized) || normalized.startsWith("/");
}

export function checkTestDatabase(env: Env = process.env): GuardVerdict {
  if (env.NODE_ENV === "production") {
    return {
      safe: false,
      reason:
        `NODE_ENV=production. ${WHY} ` +
        "Do not run `npm test` on a server or in a production environment.",
    };
  }

  const raw = env.DATABASE_URL?.trim();
  if (!raw) {
    return {
      safe: false,
      reason: `DATABASE_URL is not set; target cannot be verified so it is unsafe. ${WHY}`,
    };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Never print the URL itself: it may contain a password.
    return {
      safe: false,
      reason:
        "DATABASE_URL could not be parsed (invalid format or multiple hosts); " +
        `target cannot be verified so it is unsafe. ${WHY}`,
    };
  }

  // Every host that actually determines the connection: the URL host and any
  // query parameters (`?host=` overrides the URL hostname).
  const hosts = [
    url.hostname,
    ...url.searchParams.getAll("host"),
    ...url.searchParams.getAll("hostaddr"),
  ].filter((host) => host.trim() !== "");

  if (hosts.length === 0) {
    return {
      safe: false,
      reason: `DATABASE_URL does not specify a host; target cannot be verified so it is unsafe. ${WHY}`,
    };
  }

  const remote = hosts.find((host) => !isLocalHost(host));
  if (remote !== undefined) {
    return {
      safe: false,
      reason:
        `DATABASE_URL points to a non-local target (host: "${remote}"). ${WHY} ` +
        "Use a local database (e.g. db from docker compose at localhost:55432).",
    };
  }

  return { safe: true };
}

/** Throws with a clear reason if the target database is not safe. */
export function assertSafeTestDatabase(env: Env = process.env): void {
  const verdict = checkTestDatabase(env);
  if (!verdict.safe) {
    throw new Error(`DB test refused to run: ${verdict.reason}`);
  }
}
