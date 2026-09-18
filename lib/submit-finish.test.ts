import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REQUEST_TIMEOUT_MS } from "./post-json";
import { SUBMIT_TIMEOUT_MS, submitAnswer } from "./submit-answer";
import { parseFinishResult, submitFinish } from "./submit-finish";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const asFetch = (fn: unknown) => fn as typeof fetch;
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Sunucunun /api/game/finish'in gerçekten döndürdüğü biçim. */
const VALID_BODY = {
  sessionId: 7,
  correctCount: 3,
  wrongCount: 1,
  passCount: 2,
  durationSeconds: 300,
  answerKey: [
    {
      letter: "a",
      questionId: 11,
      clue: "İpucu",
      outcome: "correct",
      submittedAnswer: "elma",
      correctAnswer: "elma",
    },
    {
      letter: "b",
      questionId: 12,
      clue: "İpucu 2",
      outcome: "unanswered",
      submittedAnswer: null,
      correctAnswer: null,
    },
  ],
};

function hangingFetch() {
  return vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      }),
  );
}

describe("submitFinish — başarılı istek", () => {
  it("geçerli yanıtı döner", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    const result = await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, result: VALID_BODY });
  });

  it("boş cevap anahtarı (hiç sorusu olmayan oyun) da geçerli", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ...VALID_BODY, answerKey: [] }));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toMatchObject({ ok: true });
  });

  it("doğru uca, doğru gövdeyle ve iptal sinyaliyle POST atar", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/game/finish");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({ sessionId: 7 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("zamanaşımı sayacı temizlenir (sızıntı yok)", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitFinish — OK olmayan yanıt başarı sayılmaz", () => {
  it.each([400, 401, 403, 404, 429, 500, 502, 503])("HTTP %i", async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "hata" }, status));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status,
    });
  });

  it("gövde geçerli görünse bile 500 başarı sayılmaz", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY, 500));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });
});

describe("submitFinish — 2xx ama geçersiz gövde sonuç ekranını çökertmez", () => {
  const item = VALID_BODY.answerKey[0];

  it.each([
    ["JSON olmayan gövde (ör. proxy HTML sayfası)", () => new Response("<html/>", { status: 200 })],
    ["boş nesne", () => jsonResponse({})],
    ["null gövde", () => jsonResponse(null)],
    ["dizi gövde", () => jsonResponse([])],
    ["sayaçlar yok", () => jsonResponse({ answerKey: [] })],
    ["sayaç yanlış tipte", () => jsonResponse({ ...VALID_BODY, correctCount: "3" })],
    ["cevap anahtarı yok", () => jsonResponse({ ...VALID_BODY, answerKey: undefined })],
    ["cevap anahtarı dizi değil", () => jsonResponse({ ...VALID_BODY, answerKey: {} })],
    ["öğede harf yok", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, letter: 1 }] })],
    ["öğede bilinmeyen sonuç", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, outcome: "belki" }] })],
    ["öğede submittedAnswer yanlış tipte", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, submittedAnswer: 5 }] })],
    ["öğe nesne değil", () => jsonResponse({ ...VALID_BODY, answerKey: ["a"] })],
  ])("%s → invalid", async (_label, makeResponse) => {
    const fetchImpl = vi.fn(async () => makeResponse());

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("parseFinishResult: geçerli gövdeyi olduğu gibi döner, geçersizde null", () => {
    expect(parseFinishResult(VALID_BODY)).toBe(VALID_BODY);
    expect(parseFinishResult({ ...VALID_BODY, wrongCount: null })).toBeNull();
  });
});

describe("submitFinish — ağ hatası ve zaman aşımı", () => {
  it("bağlantı koparsa fırlatmaz, network döner", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("takılan istek tam 10 sn dolunca iptal edilir; öncesinde beklemeye devam eder", async () => {
    const fetchImpl = hangingFetch();
    let settled = false;

    const pending = submitFinish(7, { fetchImpl: asFetch(fetchImpl) }).then((r) => {
      settled = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
    expect((fetchImpl.mock.calls[0][1] as RequestInit).signal!.aborted).toBe(true);
  });

  it("başlıklar geldikten sonra takılan gövde de zaman aşımına uğrar", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const res = new Response(null, { status: 200 });
      vi.spyOn(res, "json").mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );
      return res;
    });

    const pending = submitFinish(7, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("özel timeoutMs uygulanır ve zaman aşımından sonra sayaç temizdir", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitFinish(7, { fetchImpl: asFetch(fetchImpl), timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(250);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("cevap isteği ve finish isteği AYNI hata yolunu kullanır", () => {
  it("varsayılan zaman aşımı aynı sabit: 10 sn", () => {
    expect(SUBMIT_TIMEOUT_MS).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  /** Her durumda iki istek de birebir aynı başarısızlığı üretmeli. */
  const CASES: [string, () => Promise<Response>, object][] = [
    ["HTTP 500", async () => jsonResponse({}, 500), { ok: false, reason: "http", status: 500 }],
    ["HTTP 401", async () => jsonResponse({}, 401), { ok: false, reason: "http", status: 401 }],
    ["HTTP 404", async () => jsonResponse({}, 404), { ok: false, reason: "http", status: 404 }],
    ["ağ hatası", async () => Promise.reject(new TypeError("Failed to fetch")), { ok: false, reason: "network" }],
    ["JSON olmayan 2xx", async () => new Response("<html/>", { status: 200 }), { ok: false, reason: "invalid" }],
    ["boş nesne 2xx", async () => jsonResponse({}), { ok: false, reason: "invalid" }],
  ];

  it.each(CASES)("%s: iki istek de aynı sonucu verir", async (_label, respond, expected) => {
    const answer = await submitAnswer(
      { sessionId: 1, questionId: 2, answer: "x" },
      { fetchImpl: asFetch(vi.fn(respond)) },
    );
    const finish = await submitFinish(1, { fetchImpl: asFetch(vi.fn(respond)) });

    expect(answer).toEqual(expected);
    expect(finish).toEqual(expected);
  });

  it("zaman aşımı: iki istek de aynı sonucu ve aynı anda verir", async () => {
    const answerFetch = hangingFetch();
    const finishFetch = hangingFetch();

    const answer = submitAnswer(
      { sessionId: 1, questionId: 2, answer: "x" },
      { fetchImpl: asFetch(answerFetch) },
    );
    const finish = submitFinish(1, { fetchImpl: asFetch(finishFetch) });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await answer).toEqual({ ok: false, reason: "timeout" });
    expect(await finish).toEqual({ ok: false, reason: "timeout" });
  });
});
