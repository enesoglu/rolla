import type { DefaultSession } from "next-auth";

/**
 * Oturumdaki kullanıcıya rolla'ya özel alanları ekler. auth.ts'teki session
 * callback'i bunları dolduruyor; burada sadece tip tarafını beyan ediyoruz.
 */
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: "user" | "moderator" | "admin";
    } & DefaultSession["user"];
  }
}
