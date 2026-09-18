import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SUBMIT_TIMEOUT_MS, submitAnswer, type SubmitAnswerRequest } from "./submit-answer";

const REQUEST: SubmitAnswerRequest = { sessionId: 7, questionId: 42, answer: "kedi" };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const asFetch = (fn: unknown) => fn as typeof fetch;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** İptal edilene kadar hiç tamamlanmayan istek: takılan sunucu. */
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

describe("submitAnswer — başarılı istek", () => {
  it.each(["correct", "wrong", "passed"] as const)("'%s' sonucunu döner", async (outcome) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome }));

    const result = await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, outcome });
  });

  it("doğru uca, doğru gövdeyle ve iptal sinyaliyle POST atar", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome: "correct" }));

    await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/answer");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual(REQUEST);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("başarıdan sonra zamanaşımı sayacı temizlenir (sızıntı yok)", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome: "wrong" }));

    await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitAnswer — OK olmayan yanıt başarı sayılmaz", () => {
  it.each([400, 401, 403, 404, 429, 500, 502, 503])("HTTP %i", async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "hata" }, status));

    const result = await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: false, reason: "http", status });
  });

  it("hata gövdesi 'outcome' taşısa bile 500 başarı sayılmaz", async () => {
    // Eski davranışın sebebi: gövdeye bakılıp status'a bakılmıyordu.
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome: "correct" }, 500));

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });

  it("gövdesi JSON olmayan 500 (ör. HTML hata sayfası) fırlatmaz", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>oops</html>", { status: 500 }));

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });
});

describe("submitAnswer — 2xx ama geçersiz gövde", () => {
  it.each([
    ["JSON olmayan gövde", () => new Response("not json", { status: 200 })],
    ["boş nesne", () => jsonResponse({})],
    ["null gövde", () => jsonResponse(null)],
    ["bilinmeyen sonuç", () => jsonResponse({ outcome: "belki" })],
    ["'unanswered' (cevap için geçersiz)", () => jsonResponse({ outcome: "unanswered" })],
    ["sonuç yanlış tipte", () => jsonResponse({ outcome: 1 })],
  ])("%s → invalid", async (_label, makeResponse) => {
    const fetchImpl = vi.fn(async () => makeResponse());

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("submitAnswer — ağ hatası", () => {
  it("bağlantı koparsa fırlatmaz, network döner", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("hata sonrası zamanaşımı sayacı temizlenir", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitAnswer — zaman aşımı", () => {
  it("varsayılan zaman aşımı ~10 sn", () => {
    expect(SUBMIT_TIMEOUT_MS).toBe(10_000);
  });

  it("takılan istek tam süre dolunca iptal edilir ve timeout döner; öncesinde beklemeye devam eder", async () => {
    const fetchImpl = hangingFetch();
    let settled = false;

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) }).then((r) => {
      settled = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
    expect(settled).toBe(true);
  });

  it("zaman aşımında fetch'e verilen sinyal gerçekten iptal edilir", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    const signal = (fetchImpl.mock.calls[0][1] as RequestInit).signal!;
    expect(signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    await pending;

    expect(signal.aborted).toBe(true);
  });

  it("başlıklar geldikten sonra takılan gövde de zaman aşımına uğrar", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      // Başlıklar tamam ama gövde hiç bitmiyor; iptal edilince okuma reddedilir.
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

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("özel timeoutMs uygulanır", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl), timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(250);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("zaman aşımından sonra sayaç temizdir", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    await pending;

    expect(vi.getTimerCount()).toBe(0);
  });

  it("zamanında dönen yavaş ama başarılı istek zaman aşımına uğramaz", async () => {
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => resolve(jsonResponse({ outcome: "correct" })), SUBMIT_TIMEOUT_MS - 100),
        ),
    );

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS - 100);

    expect(await pending).toEqual({ ok: true, outcome: "correct" });
  });
});
