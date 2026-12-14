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
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";

import { adapter } from "./lib/auth-adapter";
import { DEV_SESSION_COOKIE, isDevLoginEnabled } from "./lib/dev-login";
import { canSignIn } from "./lib/sign-in-policy";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,

  providers: [Google],

  session: { strategy: "database" },

  // Yerel parolasız giriş (lib/dev-login.ts) Auth.js'in sign-in action'ından
  // hiç geçmeden bu cookie adına elle yazıyor — sadece bayrak açıkken devrede,
  // production'da bu anahtar hiç geçmez, Auth.js'in kendi otomatik
  // (https-duyarlı) cookie adlandırması aynen kalır.
  ...(isDevLoginEnabled() ? { cookies: { sessionToken: DEV_SESSION_COOKIE } } : {}),

  pages: {
    signIn: "/giris",
    error: "/giris",
  },

  callbacks: {
    /** Any Google account with an e-mail address (lib/sign-in-policy.ts). */
    signIn({ user }) {
      return canSignIn(user);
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
