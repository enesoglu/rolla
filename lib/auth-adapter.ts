/**
 * Shared Auth.js Drizzle adapter instance. Both `auth.ts` and `lib/dev-login.ts`
 * import it from here to avoid a circular dependency.
 */
import { DrizzleAdapter } from "@auth/drizzle-adapter";

import { accounts, sessions, users, verificationTokens } from "../db/schema";
import { db } from "./db";

export const adapter = DrizzleAdapter(db, {
  usersTable: users,
  accountsTable: accounts,
  sessionsTable: sessions,
  verificationTokensTable: verificationTokens,
});
