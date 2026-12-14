/**
 * Uygulama seviyesinde hız limiti: kullanıcı başına, eylem başına, dakika
 * başına (oyun kamuya açılmadan önce gerekli). Tek bir üye
 * ya da bozuk bir istemci veritabanını, şikâyet kuyruğunu ya da belleği sel
 * ile doldurmasın; normal oyun hiçbir limite takılmasın.
 *
 * Hafıza içinde, tek süreçte: uygulama TEK konteyner olarak çalıştığı için
 * sayaçlar süreç belleğinde tutulur — yeni bağımlılık yok, paylaşılan bir
 * limiter servisi yok. Süreç yeniden başlarsa sayaçlar sıfırlanır; kabul:
 * limitin amacı sürekli baskıyı kesmek, kalıcı ceza vermek değil.
 *
 * Sabit 60 saniyelik pencere, çağ hizalı (`floor(t / WINDOW_MS)`): hem
 * saymak hem `Retry-After` hesaplamak tek aritmetik. Pencere sınırında en
 * çok iki kat istek geçebilir; limitler normal oyuna bol pay bıraktığı
 * için (cevap 180/dk — 26 harfli bir oyun ~26 istek atar) bunun oyuncuya
 * dokunması kötü niyet gerektirir.
 *
 * Saat parametre: üretim `Date.now`'a ÇAĞRIDA bakar (geç bağlanan ok, önceden
 * alınan referansa değil) — testler Date'i kaydırınca limiter onu görür.
 */
import { NextResponse } from "next/server";

/** Eylem adları: uç noktaların limiter'e bildirdiği tek liste. */
export const RATE_LIMIT_ACTIONS = [
  "game-start",
  "answer",
  "finish",
  "report",
  "moderation",
  "review",
  "admin-members",
  "guest-game-start",
  "guest-answer",
  "guest-finish",
  "site-mode",
] as const;

export type RateLimitAction = (typeof RATE_LIMIT_ACTIONS)[number];

/**
 * Kullanıcı başına dakikalık limitler — TEK tablo. Yeni bir uç nokta limit
 * isterse buraya bir satır ekler, başka yerde sayı tutmaz.
 */
export const RATE_LIMITS_PER_MINUTE: Record<RateLimitAction, number> = {
  "game-start": 10,
  answer: 180,
  finish: 20,
  report: 30,
  moderation: 60,
  /**
   * İnceleme kuyruğu: GET (sıradaki soru) ve POST (hüküm) AYNI kovayı paylaşır
   * — bir hüküm iki istektir (hüküm + sıradaki soru) ve kota içlerinde tek tek
   * sayılır. 60/dk = dakikada 30 hüküm: insanın okuma hızının çok üzerinde,
   * betiğe kalan hiçbir şey yok.
   */
  review: 60,
  /**
   * Üye katkılarını geri alma önizlemesi (GET) ve uygulaması (POST) aynı
   * yönetici kovasını paylaşır: dakikada 30 istek = 15 tam önizleme+onay.
   */
  "admin-members": 30,
  /** Guests are counted per client IP, not per user (lib/guest.ts clientIp). */
  "guest-game-start": 5,
  "guest-answer": 180,
  "guest-finish": 20,
  /** Admin site-mode switch. */
  "site-mode": 30,
};

/** Pencere uzunluğu; limitlerin birimi de bu. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** `ok: false` = reddedildi; `retryAfterSeconds` sonrasında pencere tazelenir. */
export type RateLimitDecision = { ok: true } | { ok: false; retryAfterSeconds: number };

export type RateLimiter = {
  check(action: RateLimitAction, userId: string): RateLimitDecision;
  /** Bellekte tutulan anahtar sayısı; bağladığını test eder, operasyona bakar. */
  readonly size: number;
};

type Entry = {
  /** Bu sayacın ait olduğu pencerenin başlangıcı (ms). */
  windowStart: number;
  count: number;
};

export function createRateLimiter(now: () => number = () => Date.now()): RateLimiter {
  const buckets = new Map<string, Entry>();
  /** Son süpürmeden kalan pencere; -1 = henüz süpürülmedi. */
  let sweptWindow = -1;

  return {
    get size() {
      return buckets.size;
    },

    check(action, userId) {
      const at = now();
      const windowStart = Math.floor(at / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;

      // Süpürme: pencere DEĞİŞTİĞİNDE harita bir kez boşaltılır — her
      // istekte tüm anahtarları dolaşmak yok, haritadaki her satır zaten
      // aynı pencerenin. Ayrı bir temizlik zamanlayıcısı da yok: kimse
      // dönüp dokunmasa bile pencere değiştikten sonraki ilk istek eskiyi
      // temizler. Saat geri sararsa "değişti" sanılan pencere de boşalır;
      // en kötü durum bir pencere eksik saymak, asla fazla saymak değil.
      if (sweptWindow !== windowStart) {
        buckets.clear();
        sweptWindow = windowStart;
      }

      const key = `${action}:${userId}`;
      const limit = RATE_LIMITS_PER_MINUTE[action];
      const entry = buckets.get(key);

      if (entry === undefined || entry.windowStart !== windowStart) {
        buckets.set(key, { windowStart, count: 1 });
        return { ok: true };
      }

      if (entry.count >= limit) {
        // Reddedilen istek sayacı büyütmez: baskı, pencere bitinceye
        // kadar uzatılamaz. Retry-After pencerenin kalanı, yuvarlanmış saniye.
        const windowEnd = windowStart + RATE_LIMIT_WINDOW_MS;
        return { ok: false, retryAfterSeconds: Math.ceil((windowEnd - at) / 1000) };
      }

      entry.count += 1;
      return { ok: true };
    },
  };
}

/** Uygulamanın TEK limiter'i; saat üretim saati. Uç noktalar bunu kullanır. */
export const rateLimiter = createRateLimiter();

/**
 * 429 yanıtı: `Retry-After` saniye olarak, gövde kısa Türkçe — ne zaman
 * tekrar deneneceğini söyler. Yanıt veritabanına hiçbir şey yazmadan döner;
 * yazmamak çağıranın işi, bu fonksiyonun değil (bkz. uç nokta sırası).
 *
 * Sıranın dışında kalan TEK yazı, limiter'den önce çalışır: Auth.js veritabanı
 * oturumlarıyla `auth()` çağrısının İÇİNDE oturum çerezini yenileyebilir —
 * o yazı hız limitinin değil, oturum yönetiminin parçasıdır ve bırakılır;
 * 429'ın "hiçbir şey yazmaz" sözü uç noktanın kendi yazıları içindir.
 */
export function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: `Çok fazla istek; ${retryAfterSeconds} saniye sonra tekrar dene.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
