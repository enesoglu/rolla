import { describe, expect, it, vi } from "vitest";

import { postJson, type RequestFailure } from "./post-json";

/**
 * postJson'ın 429 taşıması: hız limitine takılan istek sıradan bir başarısızlık
 * sayılır (harf ilerlemez, kilit açılır) — ama sunucunun `Retry-After`'ı
 * failure ile yukarı taşınır, ki arayüz "ne zaman tekrar dene" derken tahmin
 * etmek zorunda kalmasın. Sözleşme dar: değer YALNIZ 429'da ve tam saniye
 * 1..3600 arasında taşınır; başka her durumda failure sadedir ve arayüz
 * mevcut kısa mesajına döner.
 */

const asFetch = (fn: unknown) => fn as typeof fetch;

const response = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: "x" }), { status, headers });

/** OK olmayan yolda parse hiç çalışmaz; gövdenin biçimi önemsiz. */
function call(fetchImpl: unknown) {
  return postJson("/api/answer", {}, (json) => json, { fetchImpl: asFetch(fetchImpl) });
}

/** Tek tablo: hangi yanıt ne taşır. `undefined` = failure sade kalır. */
const RETRY_AFTER_CASES: [string, number, string | undefined, number | undefined][] = [
  ["429 ve tam saniye", 429, "37", 37],
  ["429 ve alt sınır", 429, "1", 1],
  ["429 ve üst sınır (bir saat)", 429, "3600", 3600],
  ["429 ama başlık yok", 429, undefined, undefined],
  ["503 aynı başlığı taşımış olsa bile", 503, "37", undefined],
  ["429 ama başlık bir tarih", 429, "Wed, 21 Oct 2015 07:28:00 GMT", undefined],
  ["429 ama negatif", 429, "-5", undefined],
  ["429 ama kesirli", 429, "0.5", undefined],
  ["429 ama üslü yazım", 429, "1e2", undefined],
  ["429 ama yuvarlanınca sınıra inen kesir", 429, "3600.0000000000001", undefined],
  ["429 ama sıfır", 429, "0", undefined],
  ["429 ama bir saati aşan", 429, "3601", undefined],
  ["429 ama devasa", 429, "999999999999999999", undefined],
  ["429 ama Infinity", 429, "Infinity", undefined],
  ["429 ama sayı değil", 429, "soon", undefined],
  ["404 gibi sıradan OK-dışı yanıt", 404, undefined, undefined],
];

describe("postJson — 429 ve Retry-After", () => {
  it.each(RETRY_AFTER_CASES)("%s", async (_label, status, header, seconds) => {
    const fetchImpl = vi.fn(async () =>
      response(status, header === undefined ? {} : { "Retry-After": header }),
    );

    const expected: RequestFailure =
      seconds === undefined
        ? { ok: false, reason: "http", status }
        : { ok: false, reason: "http", status, retryAfterSeconds: seconds };

    expect(await call(fetchImpl)).toEqual(expected);
  });

  it("429 bir daha denenebilir başarısızlıktır: fırlatmaz, timeout saymaz", async () => {
    const fetchImpl = vi.fn(async () => response(429, { "Retry-After": "12" }));

    await expect(call(fetchImpl)).resolves.toMatchObject({ ok: false, status: 429 });
  });
});
