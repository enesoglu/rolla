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

/** Shape returned by /api/game/finish. */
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
      clue: "Clue 1",
      outcome: "correct",
      submittedAnswer: "elma",
      correctAnswer: "elma",
    },
    {
      letter: "b",
      questionId: 12,
      clue: "Clue 2",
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

describe("submitFinish — successful request", () => {
  it("returns a valid finish response", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    const result = await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, result: VALID_BODY });
  });

  it("accepts an empty answer key", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ...VALID_BODY, answerKey: [] }));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toMatchObject({ ok: true });
  });

  it("POSTs to /api/game/finish with sessionId and abort signal", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/game/finish");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({ sessionId: 7 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("clears the timeout timer after success", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY));

    await submitFinish(7, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitFinish — non-OK response is a failure", () => {
  it.each([400, 401, 403, 404, 429, 500, 502, 503])("HTTP %i", async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "error" }, status));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status,
    });
  });

  it("does not treat 500 as success even when body looks valid", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(VALID_BODY, 500));

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });
});

describe("submitFinish — 2xx with invalid body does not crash results screen", () => {
  const item = VALID_BODY.answerKey[0];

  it.each([
    ["non-JSON body (e.g. proxy HTML)", () => new Response("<html/>", { status: 200 })],
    ["empty object", () => jsonResponse({})],
    ["null body", () => jsonResponse(null)],
    ["array body", () => jsonResponse([])],
    ["missing counts", () => jsonResponse({ answerKey: [] })],
    ["wrong count type", () => jsonResponse({ ...VALID_BODY, correctCount: "3" })],
    ["missing answerKey", () => jsonResponse({ ...VALID_BODY, answerKey: undefined })],
    ["non-array answerKey", () => jsonResponse({ ...VALID_BODY, answerKey: {} })],
    ["non-string item letter", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, letter: 1 }] })],
    ["unknown item outcome", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, outcome: "maybe" }] })],
    ["wrong item submittedAnswer type", () => jsonResponse({ ...VALID_BODY, answerKey: [{ ...item, submittedAnswer: 5 }] })],
    ["non-object answerKey item", () => jsonResponse({ ...VALID_BODY, answerKey: ["a"] })],
  ])("%s -> invalid", async (_label, makeResponse) => {
    const fetchImpl = vi.fn(async () => makeResponse());

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("parseFinishResult returns valid body as-is and null for invalid", () => {
    expect(parseFinishResult(VALID_BODY)).toBe(VALID_BODY);
    expect(parseFinishResult({ ...VALID_BODY, wrongCount: null })).toBeNull();
  });
});

describe("submitFinish — network error and timeout", () => {
  it("returns network failure instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await submitFinish(7, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("aborts a hung request at exact 10s timeout", async () => {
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

  it("times out if the body hangs after headers arrive", async () => {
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

  it("honors custom timeoutMs and cleans up timer", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitFinish(7, { fetchImpl: asFetch(fetchImpl), timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(250);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitAnswer and submitFinish share the same error path", () => {
  it("use the same 10s default timeout constant", () => {
    expect(SUBMIT_TIMEOUT_MS).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  const CASES: [string, () => Promise<Response>, object][] = [
    ["HTTP 500", async () => jsonResponse({}, 500), { ok: false, reason: "http", status: 500 }],
    ["HTTP 401", async () => jsonResponse({}, 401), { ok: false, reason: "http", status: 401 }],
    ["HTTP 404", async () => jsonResponse({}, 404), { ok: false, reason: "http", status: 404 }],
    ["network error", async () => Promise.reject(new TypeError("Failed to fetch")), { ok: false, reason: "network" }],
    ["non-JSON 2xx", async () => new Response("<html/>", { status: 200 }), { ok: false, reason: "invalid" }],
    ["empty object 2xx", async () => jsonResponse({}), { ok: false, reason: "invalid" }],
  ];

  it.each(CASES)("%s: both produce the same failure result", async (_label, respond, expected) => {
    const answer = await submitAnswer(
      { sessionId: 1, questionId: 2, answer: "x" },
      { fetchImpl: asFetch(vi.fn(respond)) },
    );
    const finish = await submitFinish(1, { fetchImpl: asFetch(vi.fn(respond)) });

    expect(answer).toEqual(expected);
    expect(finish).toEqual(expected);
  });

  it("timeout: both produce the same failure at the same instant", async () => {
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
