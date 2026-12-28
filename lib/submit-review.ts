/**
 * Client side of the review endpoint: GET (next question) and POST (verdict).
 *
 * Shares the same failure discipline as `lib/post-json.ts` (never throws;
 * uses AbortController + setTimeout for iOS compatibility and fake-timer
 * testability), while preserving 403 JSON bodies (`serverReason`) and flagging
 * 401 (`unauthorized`) so the client redirects to `/login`.
 */
import { REQUEST_TIMEOUT_MS, type RequestFailure, type RequestOptions } from "./post-json";
import type { Verdict } from "./review-queue";
import type { Locale } from "./texts";

export type { Verdict };

export type ReviewQuestionPayload = {
  questionId: number;
  /** Pool language of the clue and its answer. */
  locale: Locale;
  letter: string;
  clue: string;
  answer: string | null;
};

/** GET /api/review response: next question (or null when queue is empty) plus today's count. */
export type ReviewQueuePayload = {
  question: ReviewQuestionPayload | null;
  judgedToday: number;
};

export type SubmitReviewRequest = {
  questionId: number;
  verdict: Verdict;
};

/**
 * User-facing message returned in 403 bodies and rendered on `/review` when a
 * member's contributions have been revoked.
 */
export const REVOKED_MEMBER_MESSAGE =
  "Katkıların geri alındığı için soru kontrolüne katılamazsın.";

/** Same failure shape as game requests, plus the 403 reason message if present. */
export type ReviewEndpointFailure = RequestFailure & {
  /** Reason string from a 403 JSON body; absent on other statuses. */
  serverReason?: string;
};

function parseReviewQueue(json: unknown): ReviewQueuePayload | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const { question, judgedToday } = json as Record<string, unknown>;
  if (typeof judgedToday !== "number" || !Number.isInteger(judgedToday) || judgedToday < 0) {
    return null;
  }
  if (question === null) return { question: null, judgedToday };

  if (typeof question !== "object" || Array.isArray(question)) return null;
  const q = question as Record<string, unknown>;
  if (typeof q.questionId !== "number" || !Number.isInteger(q.questionId)) return null;
  if (q.locale !== "tr" && q.locale !== "en") return null;
  if (typeof q.letter !== "string" || typeof q.clue !== "string") return null;
  if (q.answer !== null && typeof q.answer !== "string") return null;

  return {
    question: {
      questionId: q.questionId,
      locale: q.locale,
      letter: q.letter,
      clue: q.clue,
      answer: q.answer,
    },
    judgedToday,
  };
}

/** `Retry-After` from 429: integer seconds in 1..3600 (matches postJson). */
function retryAfterOf(res: Response): number | undefined {
  const header = res.status === 429 ? (res.headers.get("Retry-After") ?? "") : "";
  const seconds = /^\d{1,4}$/.test(header) ? Number(header) : 0;
  return seconds >= 1 && seconds <= 3_600 ? seconds : undefined;
}

/** Extracts `error` from a 403 JSON body, or undefined if unreadable. */
async function serverReasonOf(res: Response): Promise<string | undefined> {
  if (res.status !== 403) return undefined;
  try {
    const json = (await res.json()) as { error?: unknown };
    return typeof json?.error === "string" ? json.error : undefined;
  } catch {
    return undefined;
  }
}

type EndpointOutcome =
  | { ok: true; json: unknown }
  | ({ ok: false; unauthorized: boolean } & ReviewEndpointFailure);

/** Shared path for GET and POST: timeout, Retry-After, 403 reason, JSON parse. */
async function callReviewEndpoint(
  method: "GET" | "POST",
  body: unknown,
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<EndpointOutcome> {
  const { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl("/api/review", {
      method,
      ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    if (!res.ok) {
      const retryAfterSeconds = retryAfterOf(res);
      const serverReason = await serverReasonOf(res);
      return {
        ok: false,
        unauthorized: res.status === 401,
        reason: "http",
        status: res.status,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        ...(serverReason !== undefined ? { serverReason } : {}),
      };
    }

    // Reading the body shares the timeout so a stalled stream cannot hang.
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return {
        ok: false,
        unauthorized: false,
        reason: controller.signal.aborted ? "timeout" : "invalid",
      };
    }

    return { ok: true, json };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      reason: controller.signal.aborted ? "timeout" : "network",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** GET /api/review result matching the review flow's `fetchQueue` contract. */
export type ReviewRequestResult =
  | { ok: true; value: ReviewQueuePayload }
  | ({ ok: false; unauthorized: boolean } & ReviewEndpointFailure);

export async function fetchReviewQuestion(
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<ReviewRequestResult> {
  const result = await callReviewEndpoint("GET", undefined, options);

  if (!result.ok) return result;
  const value = parseReviewQueue(result.json);
  if (value === null) return { ok: false, unauthorized: false, reason: "invalid" };
  return { ok: true, value };
}

export async function submitReview(
  request: SubmitReviewRequest,
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true } | ({ ok: false } & ReviewEndpointFailure)> {
  const result = await callReviewEndpoint("POST", request, options);

  if (!result.ok) {
    // 401 redirects to /login just like GET; carry failure fields including 403 serverReason.
    return {
      ok: false,
      reason: result.reason,
      ...(result.status !== undefined ? { status: result.status } : {}),
      ...(result.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: result.retryAfterSeconds }
        : {}),
      ...(result.serverReason !== undefined ? { serverReason: result.serverReason } : {}),
    };
  }

  // Only 2xx with `{ ok: true }` counts as success.
  return (result.json as { ok?: unknown } | null)?.ok === true
    ? { ok: true }
    : { ok: false, reason: "invalid" };
}
