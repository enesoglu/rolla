import { describe, expect, it, vi } from "vitest";

import { fetchReviewQuestion, submitReview, type ReviewQueuePayload } from "./submit-review";

const asFetch = (fn: unknown) => fn as typeof fetch;

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

const VALID_QUEUE: ReviewQueuePayload = {
  question: { questionId: 7, letter: "z", clue: "test ipucu", answer: "zeytin" },
  judgedToday: 12,
};

describe("fetchReviewQuestion — yanıtın çözümlenmesi", () => {
  it("soru, harf, tanım, cevap ve bugünkü sayıyı değer olarak verir", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_QUEUE));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
      value: VALID_QUEUE,
    });
  });

  it("kuyruk boşken question null kalır, sayı yine doludur", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ question: null, judgedToday: 3 }));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
      value: { question: null, judgedToday: 3 },
    });
  });

  it.each([
    ["soru alanları eksik", { question: { questionId: 7, letter: "z" }, judgedToday: 0 }],
    ["harf sayı", { question: { questionId: 7, letter: 5, clue: "x", answer: null }, judgedToday: 0 }],
    ["answer sayı", { question: { questionId: 7, letter: "z", clue: "x", answer: 9 }, judgedToday: 0 }],
    ["questionId kesikli", { question: { questionId: 1.5, letter: "z", clue: "x", answer: null }, judgedToday: 0 }],
    ["judgedToday negatif", { question: null, judgedToday: -1 }],
    ["judgedToday kesikli", { question: null, judgedToday: 1.5 }],
    ["judgedToday yok", { question: null }],
    ["question yok", {}],
    ["dizi", []],
    ["null", null],
  ])("bozuk gövde %s → invalid, fırlatma yok", async (_label, body) => {
    const fetchImpl = vi.fn(async () => jsonResponse(body));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      unauthorized: false,
      reason: "invalid",
    });
  });

  it("bozuk JSON gövdesi → invalid", async () => {
    const fetchImpl = vi.fn(async () => new Response("{locale:", { status: 200 }));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("fetchReviewQuestion — OK olmayan yanıt ve ağ", () => {
  it("401 ayrı işaretlenir: istemci hata metni yerine /giris'e gider", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "Giriş gerekli" }, 401));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      unauthorized: true,
      status: 401,
    });
  });

  it("429'da sunucunun söylediği bekleme süresi taşınır", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "x" }), {
          status: 429,
          headers: { "Retry-After": "37" },
        }),
    );

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      unauthorized: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 37,
    });
  });

  it("ağ hatası fırlatmaz, network failure olur", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      unauthorized: false,
      reason: "network",
    });
  });

  it("takılan istek zaman aşımıyla kesilir: timeout failure", async () => {
    const fetchImpl = vi.fn(
      (_url: unknown, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    await expect(
      fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl), timeoutMs: 5 }),
    ).resolves.toEqual({ ok: false, unauthorized: false, reason: "timeout" });
  });
});

describe("submitReview — POST tarafı", () => {
  const request = { questionId: 7, verdict: "broken" as const };

  it("ok yanıtını { ok: true } olarak indirger; istek POST ve gövdeli", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/review");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(request);
  });

  it("403'ün gövdesindeki gerekçe failure ile taşınır — GET 429 verse bile eldedir", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: "Katkıların geri alındığı için soru kontrolüne katılamazsın." }, 403),
    );

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 403,
      serverReason: "Katkıların geri alındığı için soru kontrolüne katılamazsın.",
    });
  });

  it("403 gövdesi okunamazsa failure sadedir; red zaten bellidir", async () => {
    const fetchImpl = vi.fn(async () => new Response("{locale:", { status: 403 }));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 403,
    });
  });

  it("403 olmayan reddin gövdesi taşınmaz; 429 yine bekleme süresi verir", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Çok hızlı" }), {
          status: 429,
          headers: { "Retry-After": "12" },
        }),
    );

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 12,
    });
  });

  it("ağ hatası fırlatmaz, network failure olur", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("ok alandan yoksun gövde invalid'dir", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });

  it("takılan istek zaman aşımıyla kesilir: timeout failure", async () => {
    const fetchImpl = vi.fn(
      (_url: unknown, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    await expect(
      submitReview(request, { fetchImpl: asFetch(fetchImpl), timeoutMs: 5 }),
    ).resolves.toEqual({ ok: false, reason: "timeout" });
  });
});
