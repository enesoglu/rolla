/**
 * Yerel, parolasız geliştirici girişi. Auth.js'in Credentials provider'ı
 * bilerek KULLANILMIYOR: resmi olarak sadece JWT session stratejisiyle
 * çalışıyor, bizse rol/güven skoru değişikliğinin anında geçerli olması
 * için "database" stratejisindeyiz (auth.ts). Bunun yerine Auth.js'in
 * database stratejisinde zaten yaptığı işin aynısını elle yapıyoruz:
 * gerçek bir `sessions` satırı, `auth()`'un okuduğu gerçek session cookie'si.
 * Böylece production'da çalışan kod yolunun birebir aynısı yerelde de
 * çalışmış olur.
 */
import { randomUUID } from "node:crypto";

import { adapter } from "./auth-adapter";

const DEV_LOGIN_EMAIL = "dev@localhost";

/** Auth.js'in database stratejisindeki varsayılan `session.maxAge` — auth.ts bunu override etmiyor. */
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function isDevLoginEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ALLOW_DEV_LOGIN === "1";
}

/**
 * Cookie adı burada sabitlenir ve hem auth.ts'in NextAuth config'ine hem
 * elle set edilen cookie'ye AYNI sabit verilir — Auth.js'in private
 * `__Secure-` önekleme mantığını tahmin etmek yerine tek kaynak.
 * auth.ts bu override'ı SADECE isDevLoginEnabled() true iken uyguluyor;
 * production Auth.js'in kendi otomatik cookie adlandırmasına dokunulmadan kalıyor.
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

export async function createDevSession(): Promise<{ sessionToken: string; expires: Date }> {
  if (!isDevLoginEnabled()) {
    throw new Error("Yerel geliştirme girişi bu ortamda kapalı.");
  }

  // DrizzleAdapter bu üç metodu her zaman uygular; Adapter arayüzündeki
  // opsiyonellik generic adaptörler için, bizimkinde geçerli değil.
  let user = await adapter.getUserByEmail!(DEV_LOGIN_EMAIL);
  if (!user) {
    user = await adapter.createUser!({
      id: randomUUID(),
      email: DEV_LOGIN_EMAIL,
      name: "Yerel Geliştirici",
      emailVerified: null,
    });
  }
  // role hiç set edilmiyor: users.role default'u ("user") devreye giriyor,
  // bypass üzerinden asla moderatör/admin çıkmaz.

  const sessionToken = randomUUID();
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  await adapter.createSession!({ sessionToken, userId: user.id, expires });

  return { sessionToken, expires };
}
