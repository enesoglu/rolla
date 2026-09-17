/**
 * Auth.js v5 yapılandırması.
 *
 * Oturum stratejisi bilerek "database": şemadaki sessions tablosu bunun için
 * var, ve bir üyenin yetkisini (role) ya da güven skorunu değiştirdiğimizde
 * değişiklik anında geçerli oluyor — JWT'de token süresi dolana kadar eski
 * bilgi cepte taşınırdı. Bedeli, Edge middleware'de oturum doğrulanamaması;
 * bu yüzden middleware yok, kontroller Node tarafında (route handler ve sunucu
 * bileşeni) yapılıyor.
 */
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";

import { accounts, sessions, users, verificationTokens } from "./db/schema";
import { db } from "./lib/db";

/**
 * Kapalı devre pilot listesi. Google ile giriş tek başına HERKESE kapı açar —
 * dünyadaki her Google hesabı geçerli bir kimliktir. Pilotun "sadece
 * arkadaşlarım" olması bu listeye bağlı.
 *
 * Liste boşsa kimse giremez. Bu bilinçli: yanlış yapılandırmada kapıyı açık
 * bırakmaktansa kapalı bırakmak yeğdir.
 */
function allowedEmails(): string[] {
  return (process.env.AUTH_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),

  providers: [Google],

  session: { strategy: "database" },

  pages: {
    signIn: "/giris",
    error: "/giris",
  },

  callbacks: {
    /** Davetli olmayanı içeri alma. */
    signIn({ user }) {
      const list = allowedEmails();
      if (list.length === 0) {
        console.warn(
          "[auth] AUTH_ALLOWED_EMAILS boş — kapalı devre pilotta kimse giriş yapamaz.",
        );
        return false;
      }
      const email = user.email?.toLowerCase();
      return Boolean(email && list.includes(email));
    },

    /**
     * Oturuma id ve rolü taşı. Veritabanı stratejisinde `user` doğrudan
     * users satırıdır, yani role zaten yüklü gelir.
     */
    session({ session, user }) {
      session.user.id = user.id;
      session.user.role =
        (user as { role?: "user" | "moderator" | "admin" }).role ?? "user";
      return session;
    },
  },
});
