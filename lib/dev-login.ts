/**
 * Local passwordless developer login. Auth.js's Credentials provider is
 * intentionally NOT used: it only supports JWT sessions, whereas we use the
 * "database" strategy (auth.ts) so role/trust changes take effect immediately.
 * Instead we create a real `sessions` row and cookie so local dev runs the
 * exact same session path as production.
 */
import { randomUUID } from "node:crypto";

import { adapter } from "./auth-adapter";

const DEV_LOGIN_EMAIL = "dev@localhost";

/** Default `session.maxAge` for Auth.js database strategy (auth.ts does not override it). */
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function isDevLoginEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ALLOW_DEV_LOGIN === "1";
}

/**
 * Cookie config shared between NextAuth (`auth.ts`) and the manual cookie
 * setter so both stay in sync. Applied only when `isDevLoginEnabled()` is
 * true; production keeps Auth.js's automatic cookie naming.
 */
export const DEV_SESSION_COOKIE = {
  name: "authjs.session-token",
  options: {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: false,
  },
} as const;

/**
 * `email` is only for tests so each test uses a disposable address without
 * touching `dev@localhost` or its telemetry. Real callers (app/login/page.tsx)
 * omit it.
 */
export async function createDevSession(
  email: string = DEV_LOGIN_EMAIL,
): Promise<{ sessionToken: string; expires: Date }> {
  if (!isDevLoginEnabled()) {
    throw new Error("Local developer login is disabled in this environment.");
  }

  // DrizzleAdapter always implements these three methods.
  let user = await adapter.getUserByEmail!(email);
  if (!user) {
    user = await adapter.createUser!({
      id: randomUUID(),
      email,
      name: "Local Developer",
      emailVerified: null,
    });
  }
  // Role is never set here: defaults to "user" so dev bypass never grants staff access.

  const sessionToken = randomUUID();
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  await adapter.createSession!({ sessionToken, userId: user.id, expires });

  return { sessionToken, expires };
}
