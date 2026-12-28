/**
 * Single failure/timeout wrapper for game JSON POST requests. Both
 * `lib/submit-answer.ts` and `lib/submit-finish.ts` go through here so error
 * handling cannot drift between them.
 *
 * Reduces network errors, non-2xx responses, timeouts, and malformed payloads
 * into a discriminated `RequestResult<T>` without throwing. Only 2xx with a
 * valid parsed body counts as `ok`.
 *
 * Uses `AbortController` + `setTimeout` instead of `AbortSignal.timeout` for
 * Safari/iOS compatibility and fake-timer testability.
 */

export type RequestFailureReason =
  /** Non-OK HTTP response (401 / 404 / 429 / 500 ...). */
  | "http"
  /** Request did not complete within REQUEST_TIMEOUT_MS. */
  | "timeout"
  /** Connection failed or dropped. */
  | "network"
  /** 2xx response whose body failed validation. */
  | "invalid";

export type RequestFailure = {
  ok: false;
  reason: RequestFailureReason;
  status?: number;
  /** `Retry-After` seconds when status is 429. */
  retryAfterSeconds?: number;
};

export type RequestResult<T> = { ok: true; value: T } | RequestFailure;

export const REQUEST_TIMEOUT_MS = 10_000;

export type RequestOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** `GET` sends no body. */
  method?: "GET" | "POST";
};

/**
 * @param parse Validates and types the JSON body; returns `null` when invalid.
 */
export async function postJson<T>(
  url: string,
  body: unknown,
  parse: (json: unknown) => T | null,
  { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS, method = "POST" }: RequestOptions = {},
): Promise<RequestResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method,
      ...(method === "POST"
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
      signal: controller.signal,
    });

    if (!res.ok) {
      // Only propagate Retry-After on 429, bounded to integer seconds 1..3600.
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

    // Reading the body shares the same timeout so a stalled stream cannot hang.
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
