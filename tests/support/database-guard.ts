/**
 * DB'ye yazan testlerin ÜRETİM veritabanına karşı çalışmasını engelleyen tek
 * yer. Testler `.env`'deki DATABASE_URL'i kullanıyor ve gerçek veri ekleyip
 * siliyor; sunucuda `npm run test` çalıştırmak canlı veriyi kirletebilir.
 *
 * İzin listesi, engel listesi DEĞİL: yalnızca açıkça yerel olduğu bilinen
 * hedeflere izin verilir, geri kalan her şey (bilinmeyen host, çözümlenemeyen
 * URL, eksik değişken) reddedilir. Üretimin DATABASE_URL'i bir docker servis
 * adı (`db`) — uzak bir IP gibi görünmüyor, bu yüzden "uzaktaysa reddet"
 * kuralı tam da bu vakayı kaçırırdı.
 *
 * Mesajlar kullanıcı adı ve parolayı ASLA içermez, yalnızca host'u.
 */

export type GuardVerdict = { safe: true } | { safe: false; reason: string };

type Env = Readonly<Record<string, string | undefined>>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const WHY =
  "Bu testler gerçek veri ekler ve siler; yalnızca yerel (localhost) bir geliştirme " +
  "veritabanına karşı çalışır.";

/** Unix soket yolu (`?host=/var/run/postgresql`) yereldir. */
function isLocalHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return LOCAL_HOSTS.has(normalized) || normalized.startsWith("/");
}

export function checkTestDatabase(env: Env = process.env): GuardVerdict {
  if (env.NODE_ENV === "production") {
    return {
      safe: false,
      reason:
        `NODE_ENV=production. ${WHY} ` +
        "Sunucuda ya da üretim ortamında `npm run test` çalıştırma.",
    };
  }

  const raw = env.DATABASE_URL?.trim();
  if (!raw) {
    return {
      safe: false,
      reason: `DATABASE_URL tanımlı değil; hedef doğrulanamadığı için güvenli sayılmaz. ${WHY}`,
    };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // URL'nin kendisini yazdırmıyoruz: içinde parola olabilir.
    return {
      safe: false,
      reason:
        "DATABASE_URL çözümlenemedi (geçersiz biçim ya da birden çok host); " +
        `hedef doğrulanamadığı için güvenli sayılmaz. ${WHY}`,
    };
  }

  // Bağlantıyı gerçekten belirleyen her host: URL'deki ve sorgu parametresiyle
  // verilenler (`?host=` URL'deki host'un üstüne yazabilir).
  const hosts = [
    url.hostname,
    ...url.searchParams.getAll("host"),
    ...url.searchParams.getAll("hostaddr"),
  ].filter((host) => host.trim() !== "");

  if (hosts.length === 0) {
    return {
      safe: false,
      reason: `DATABASE_URL bir host belirtmiyor; hedef doğrulanamadığı için güvenli sayılmaz. ${WHY}`,
    };
  }

  const remote = hosts.find((host) => !isLocalHost(host));
  if (remote !== undefined) {
    return {
      safe: false,
      reason:
        `DATABASE_URL yerel olmayan bir hedefe işaret ediyor (host: "${remote}"). ${WHY} ` +
        "Yerel bir veritabanı kullan (ör. docker compose'taki db, localhost:55432).",
    };
  }

  return { safe: true };
}

/** Güvenli değilse sebebini açıkça söyleyerek fırlatır. */
export function assertSafeTestDatabase(env: Env = process.env): void {
  const verdict = checkTestDatabase(env);
  if (!verdict.safe) {
    throw new Error(`DB testi çalışmayı reddetti: ${verdict.reason}`);
  }
}
