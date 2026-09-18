/**
 * Auth.js Drizzle adapter, tek yerde kurulur. auth.ts ve lib/dev-login.ts
 * aynı örneği paylaşır — döngüsel import olmasın diye burada, ikisinin
 * arasında değil.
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
