/**
 * Client side of the finish-game request. Shares error handling with
 * `lib/post-json.ts` (non-OK response, network error, 10s timeout, garbled body).
 */
import { postJson, type RequestFailure, type RequestOptions } from "./post-json";
import type { AnswerKeyItem, SessionSummary } from "./session";

/** Fields read by the results screen; the server response is a superset. */
export type FinishResult = SessionSummary & { answerKey: AnswerKeyItem[] };

export type SubmitFinishResult = { ok: true; result: FinishResult } | RequestFailure;

const OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed", "unanswered"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

function isAnswerKeyItem(value: unknown): value is AnswerKeyItem {
  return (
    isObject(value) &&
    typeof value.letter === "string" &&
    typeof value.questionId === "number" &&
    typeof value.clue === "string" &&
    OUTCOMES.includes(value.outcome) &&
    isNullableString(value.submittedAnswer) &&
    isNullableString(value.correctAnswer)
  );
}

/**
 * Validates only the fields the results screen reads so a malformed 2xx body
 * (e.g. a proxy HTML error page) is treated as a retryable failure.
 */
export function parseFinishResult(json: unknown): FinishResult | null {
  if (!isObject(json)) return null;

  const { correctCount, wrongCount, passCount, answerKey } = json;
  if (!isCount(correctCount) || !isCount(wrongCount) || !isCount(passCount)) return null;
  if (!Array.isArray(answerKey) || !answerKey.every(isAnswerKeyItem)) return null;

  return json as FinishResult;
}

export async function submitFinish(
  sessionId: number,
  options: RequestOptions = {},
): Promise<SubmitFinishResult> {
  const result = await postJson("/api/game/finish", { sessionId }, parseFinishResult, options);
  return result.ok ? { ok: true, result: result.value } : result;
}
