import { describe, expect, it, vi } from "vitest";

import { fetchReviewQuestion, submitReview, type ReviewQueuePayload } from "./submit-review";

const asFetch = (fn: unknown) => fn as typeof fetch;

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

const VALID_QUEUE: ReviewQueuePayload = {
  question: { questionId: 7, locale: "tr", letter: "z", clue: "test clue", answer: "zeytin" },
  judgedToday: 12,
};

describe("fetchReviewQuestion — response parsing", () => {
  it("returns question, letter, clue, answer, and today's count", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_QUEUE));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
      value: VALID_QUEUE,
    });
  });

  it("returns question: null with count when queue is empty", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ question: null, judgedToday: 3 }));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
      value: { question: null, judgedToday: 3 },
    });
  });

  it.each([
    ["missing question fields", { question: { questionId: 7, letter: "z" }, judgedToday: 0 }],
    ["numeric letter", { question: { questionId: 7, letter: 5, clue: "x", answer: null }, judgedToday: 0 }],
    ["numeric answer", { question: { questionId: 7, letter: "z", clue: "x", answer: 9 }, judgedToday: 0 }],
    ["non-integer questionId", { question: { questionId: 1.5, letter: "z", clue: "x", answer: null }, judgedToday: 0 }],
    ["negative judgedToday", { question: null, judgedToday: -1 }],
    ["non-integer judgedToday", { question: null, judgedToday: 1.5 }],
    ["missing judgedToday", { question: null }],
    ["missing question", {}],
    ["array", []],
    ["null", null],
  ])("malformed body %s -> invalid without throwing", async (_label, body) => {
    const fetchImpl = vi.fn(async () => jsonResponse(body));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      unauthorized: false,
      reason: "invalid",
    });
  });

  it("malformed JSON body -> invalid", async () => {
    const fetchImpl = vi.fn(async () => new Response("{locale:", { status: 200 }));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("fetchReviewQuestion — non-OK responses and network", () => {
  it("flags 401 as unauthorized so the client redirects to /login", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "Sign-in required" }, 401));

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      unauthorized: true,
      status: 401,
    });
  });

  it("carries Retry-After on 429", async () => {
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

  it("turns network errors into network failure without throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    await expect(fetchReviewQuestion({ fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      unauthorized: false,
      reason: "network",
    });
  });

  it("aborts a hung request and returns timeout failure", async () => {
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

describe("submitReview — POST", () => {
  const request = { questionId: 7, verdict: "broken" as const };

  it("reduces ok response to { ok: true } with POST JSON body", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: true,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/review");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(request);
  });

  it("carries 403 reason in serverReason", async () => {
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

  it("returns plain HTTP failure when 403 body is unreadable", async () => {
    const fetchImpl = vi.fn(async () => new Response("{locale:", { status: 403 }));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 403,
    });
  });

  it("omits serverReason on non-403 errors and carries Retry-After on 429", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Too fast" }), {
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

  it("returns network failure without throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("treats body missing { ok: true } as invalid", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));

    await expect(submitReview(request, { fetchImpl: asFetch(fetchImpl) })).resolves.toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });

  it("aborts a hung request and returns timeout failure", async () => {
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
