/**
 * Auth.js v5 configuration.
 *
 * Uses the "database" session strategy intentionally: the `sessions` table backs
 * active sessions so role or trust-score changes take effect immediately (with
 * JWTs, stale claims persist until token expiry). Because Edge middleware cannot
 * verify database sessions, there is no middleware and checks run in Node
 * (route handlers and server components).
 */
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";

import { adapter } from "./lib/auth-adapter";
import { DEV_SESSION_COOKIE, isDevLoginEnabled } from "./lib/dev-login";
import { canSignIn } from "./lib/sign-in-policy";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,

  providers: [Google],

  session: { strategy: "database" },

  // Local passwordless dev login (lib/dev-login.ts) writes directly to this
  // cookie name without going through Auth.js's sign-in action. Active only
  // when the dev flag is on; omitted in production so Auth.js keeps its
  // automatic HTTPS-aware cookie naming.
  ...(isDevLoginEnabled() ? { cookies: { sessionToken: DEV_SESSION_COOKIE } } : {}),

  pages: {
    signIn: "/login",
    error: "/login",
  },

  callbacks: {
    /** Any Google account with an e-mail address (lib/sign-in-policy.ts). */
    signIn({ user }) {
      return canSignIn(user);
    },

    /**
     * Attach id and role to the session. Under the database strategy, `user`
     * is the users row directly, so `role` is already loaded.
     */
    session({ session, user }) {
      session.user.id = user.id;
      session.user.role =
        (user as { role?: "user" | "moderator" | "admin" }).role ?? "user";
      return session;
    },
  },
});
