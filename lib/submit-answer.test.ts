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

/** Request that never settles until aborted: simulates a hung server. */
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

describe("submitAnswer — successful request", () => {
  it.each(["correct", "wrong", "passed"] as const)("returns '%s' outcome", async (outcome) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome }));

    const result = await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, outcome });
  });

  it("POSTs to /api/answer with JSON body and abort signal", async () => {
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

  it("clears the timeout timer after success", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome: "wrong" }));

    await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitAnswer — non-OK response is a failure", () => {
  it.each([400, 401, 403, 404, 429, 500, 502, 503])("HTTP %i", async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "error" }, status));

    const result = await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: false, reason: "http", status });
  });

  it("does not treat 500 as success even if body includes 'outcome'", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ outcome: "correct" }, 500));

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });

  it("does not throw on non-JSON 500 body (e.g. HTML error page)", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>oops</html>", { status: 500 }));

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });
});

describe("submitAnswer — 2xx with invalid body", () => {
  it.each([
    ["non-JSON body", () => new Response("not json", { status: 200 })],
    ["empty object", () => jsonResponse({})],
    ["null body", () => jsonResponse(null)],
    ["unknown outcome", () => jsonResponse({ outcome: "maybe" })],
    ["'unanswered' (invalid for answer)", () => jsonResponse({ outcome: "unanswered" })],
    ["wrong outcome type", () => jsonResponse({ outcome: 1 })],
  ])("%s -> invalid", async (_label, makeResponse) => {
    const fetchImpl = vi.fn(async () => makeResponse());

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("submitAnswer — network error", () => {
  it("returns network failure instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) })).toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("clears timeout timer after network error", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    await submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("submitAnswer — timeout", () => {
  it("uses 10s default timeout", () => {
    expect(SUBMIT_TIMEOUT_MS).toBe(10_000);
  });

  it("aborts a hung request at exact timeout and returns timeout", async () => {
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

  it("aborts the AbortSignal passed to fetch", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    const signal = (fetchImpl.mock.calls[0][1] as RequestInit).signal!;
    expect(signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    await pending;

    expect(signal.aborted).toBe(true);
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

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("honors custom timeoutMs", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl), timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(250);

    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("clears timer after timeout", async () => {
    const fetchImpl = hangingFetch();

    const pending = submitAnswer(REQUEST, { fetchImpl: asFetch(fetchImpl) });
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    await pending;

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not time out a slow request that finishes in time", async () => {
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
