/**
 * The moderation panel's client side of resolving a report. It shares the one
 * request/failure path of the game (lib/post-json.ts): a non-2xx answer, a
 * network error, a timeout and a garbled body all come back as a failure, never
 * as a thrown error and never as a success.
 *
 * A 2xx answer carries a `status` saying what actually happened. "Already
 * resolved" is a normal answer, not a failure: it is what the second click of a
 * double click gets.
 */
import type { QuestionStatus } from "./moderation-types";
import { postJson, type RequestFailure, type RequestOptions } from "./post-json";

export const RESOLVE_STATUSES = [
  "resolved",
  "already_resolved",
  "already_in_status",
  "already_accepted",
  "no_typed_answer",
  "unknown_rejected_answer",
  "close_count_changed",
] as const;

export type ResolveStatus = (typeof RESOLVE_STATUSES)[number];

export type ResolveResponse = {
  status: ResolveStatus;
  /** Pulling a question: the reports it closed. */
  closedReportIds?: number[];
  /** Pulling a question that was already in the requested status: what it is. */
  currentStatus?: QuestionStatus;
  /** Adding an answer: the text that was added. */
  answerText?: string;
  /** Pulling a question whose pending count changed since it was confirmed: the real count. */
  closeCount?: number;
};

export type SubmitResolveResult = { ok: true; response: ResolveResponse } | RequestFailure;

export type ResolveAction = "reject" | "pull" | "add-answer";

export function resolveUrl(reportId: number, action: ResolveAction): string {
  return `/api/moderation/reports/${reportId}/${action}`;
}

export function parseResolveResponse(json: unknown): ResolveResponse | null {
  const status = (json as { status?: unknown } | null)?.status;
  return RESOLVE_STATUSES.includes(status as ResolveStatus) ? (json as ResolveResponse) : null;
}

export async function submitResolve(
  reportId: number,
  action: ResolveAction,
  body: unknown = {},
  options: RequestOptions = {},
): Promise<SubmitResolveResult> {
  const result = await postJson(resolveUrl(reportId, action), body, parseResolveResponse, options);
  return result.ok ? { ok: true, response: result.value } : result;
}
