import { describe, expect, it, vi } from "vitest";

import { postJson, type RequestFailure } from "./post-json";

/**
 * postJson's 429 handling: a rate-limited request is treated as a normal
 * failure (letter does not advance, lock releases), while carrying `Retry-After`
 * when it is a valid integer in 1..3600 seconds.
 */

const asFetch = (fn: unknown) => fn as typeof fetch;

const response = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: "x" }), { status, headers });

/** On non-OK paths parse is not invoked, so body shape does not matter. */
function call(fetchImpl: unknown) {
  return postJson("/api/answer", {}, (json) => json, { fetchImpl: asFetch(fetchImpl) });
}

/** Single table of response -> expected retryAfterSeconds (`undefined` = omitted). */
const RETRY_AFTER_CASES: [string, number, string | undefined, number | undefined][] = [
  ["429 with integer seconds", 429, "37", 37],
  ["429 at lower bound", 429, "1", 1],
  ["429 at upper bound (one hour)", 429, "3600", 3600],
  ["429 without header", 429, undefined, undefined],
  ["503 even with Retry-After header", 503, "37", undefined],
  ["429 with HTTP date header", 429, "Wed, 21 Oct 2015 07:28:00 GMT", undefined],
  ["429 with negative value", 429, "-5", undefined],
  ["429 with fractional seconds", 429, "0.5", undefined],
  ["429 with exponential notation", 429, "1e2", undefined],
  ["429 with float near boundary", 429, "3600.0000000000001", undefined],
  ["429 with zero", 429, "0", undefined],
  ["429 over one hour", 429, "3601", undefined],
  ["429 with huge number", 429, "999999999999999999", undefined],
  ["429 with Infinity", 429, "Infinity", undefined],
  ["429 with non-numeric string", 429, "soon", undefined],
  ["404 non-OK response", 404, undefined, undefined],
];

describe("postJson — 429 and Retry-After", () => {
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

  it("treats 429 as a retryable failure without throwing or timing out", async () => {
    const fetchImpl = vi.fn(async () => response(429, { "Retry-After": "12" }));

    await expect(call(fetchImpl)).resolves.toMatchObject({ ok: false, status: 429 });
  });
});
