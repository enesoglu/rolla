import type { DefaultSession } from "next-auth";

/**
 * Adds rolla-specific fields to the session user. The session callback in
 * auth.ts populates them; this file provides the TypeScript declaration.
 */
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: "user" | "moderator" | "admin";
    } & DefaultSession["user"];
  }
}
