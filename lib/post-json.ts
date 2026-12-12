/**
 * Oyunun sunucuya attığı JSON POST isteklerinin TEK hata yolu. Cevap isteği
 * (lib/submit-answer.ts) ve oyunu bitirme isteği (lib/submit-finish.ts) aynı
 * kodu kullanır: iki ayrı hata yolu zamanla ayrışır, biri düzeltilirken diğeri
 * unutulur — `finishGame` tam olarak böyle unutulmuştu.
 *
 * Ağ, sunucu hatası, zaman aşımı ve bozuk yanıtı TEK bir sonuç tipine indirger;
 * hiçbir durumda fırlatmaz. Yalnızca 2xx VE geçerli bir gövde "ok" sayılır:
 * eskiden `res.json()`'ın çıktısı status'a bakılmadan kullanılıyordu, OK olmayan
 * bir yanıt başarı gibi işleniyordu.
 *
 * Hız limiti (429) de OK olmayan bir yanıttır: akışın geri kalanı için
 * başarısızlık sayılır, harf ilerlemez. Ama yanıtla gelen `Retry-After`
 * (saniye) failure'a taşınır — "ne zaman tekrar dene" bilgisini istemci
 * tahmin etmez, sunucudan alır.
 *
 * Zaman aşımı: istek takılırsa oyuncu (ve `single-flight` kilidi) süre bitene
 * kadar çakılı kalırdı. AbortController ile kesilir; `AbortSignal.timeout`
 * yerine bilerek AbortController + setTimeout — eski iOS'ta yok ve sahte
 * zamanlayıcıyla test edilemiyor.
 */

export type RequestFailureReason =
  /** OK olmayan HTTP yanıtı (401 / 404 / 429 / 500 ...). */
  | "http"
  /** İstek REQUEST_TIMEOUT_MS içinde tamamlanmadı. */
  | "timeout"
  /** Bağlantı kurulamadı ya da koptu. */
  | "network"
  /** 2xx geldi ama gövde geçerli bir sonuç taşımıyor. */
  | "invalid";

export type RequestFailure = {
  ok: false;
  reason: RequestFailureReason;
  status?: number;
  /** 429 ile geldiğinde `Retry-After`: bu kadar saniye sonra tekrar dene. */
  retryAfterSeconds?: number;
};

export type RequestResult<T> = { ok: true; value: T } | RequestFailure;

export const REQUEST_TIMEOUT_MS = 10_000;

export type RequestOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * @param parse Gövdeyi doğrular ve tipler; geçersizse `null` döner.
 */
export async function postJson<T>(
  url: string,
  body: unknown,
  parse: (json: unknown) => T | null,
  { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }: RequestOptions = {},
): Promise<RequestResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      // Bekleme süresi yalnız 429'da taşınır: başka durum (ör. 503) aynı
      // başlığı taşımış olsa bile hız limiti söz konusu değil, mesaj
      // karışmasın. Değer de sözleşmeye bağlı: tam saniye, 1..3600 —
      // tarih, negatif, kesirli, devasa ya da Infinity yok sayılır ve
      // failure sade kalır; arayüz varsayılan mesaja döner.
      const header = res.status === 429 ? (res.headers.get("Retry-After") ?? "") : "";
      const retryAfter = /^\d{1,4}$/.test(header) ? Number(header) : 0;
      return {
        ok: false,
        reason: "http",
        status: res.status,
        ...(retryAfter >= 1 && retryAfter <= 3_600
          ? { retryAfterSeconds: retryAfter }
          : {}),
      };
    }

    // Gövdeyi okumak da aynı zaman aşımının altında: başlıklar geldikten sonra
    // takılan bir gövde de oyuncuyu kilitlememeli.
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return { ok: false, reason: controller.signal.aborted ? "timeout" : "invalid" };
    }

    const value = parse(json);
    if (value === null) return { ok: false, reason: "invalid" };

    return { ok: true, value };
  } catch {
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
