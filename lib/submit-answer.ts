/**
 * Client side of the answer/pass request. Error handling (non-OK response,
 * network error, 10s timeout, garbled body) lives in `lib/post-json.ts`; this
 * module only validates the `outcome` field. Retrying is safe because the
 * server is idempotent per question (lib/record-answer.ts).
 */
import {
  postJson,
  REQUEST_TIMEOUT_MS,
  type RequestFailure,
  type RequestFailureReason,
  type RequestOptions,
} from "./post-json";

export type AnswerOutcome = "correct" | "wrong" | "passed";

export type SubmitAnswerRequest = {
  sessionId: number;
  questionId: number;
  answer: string;
};

export type SubmitFailureReason = RequestFailureReason;

export type SubmitResult = { ok: true; outcome: AnswerOutcome } | RequestFailure;

export const SUBMIT_TIMEOUT_MS = REQUEST_TIMEOUT_MS;

const OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed"];

function isAnswerOutcome(value: unknown): value is AnswerOutcome {
  return OUTCOMES.includes(value);
}

function parseOutcome(json: unknown): AnswerOutcome | null {
  const outcome = (json as { outcome?: unknown } | null)?.outcome;
  return isAnswerOutcome(outcome) ? outcome : null;
}

export async function submitAnswer(
  request: SubmitAnswerRequest,
  options: RequestOptions = {},
): Promise<SubmitResult> {
  const result = await postJson("/api/answer", request, parseOutcome, options);
  return result.ok ? { ok: true, outcome: result.value } : result;
}
