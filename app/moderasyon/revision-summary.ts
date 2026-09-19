/**
 * A one-line, readable summary of what a revision changed. `before` and
 * `after` are free-form jsonb, so every read is defensive: an unfamiliar shape
 * falls back to raw JSON rather than throwing on a page a moderator needs.
 */
import type { QuestionStatus, RevisionType } from "../../lib/moderation-types";
import { QUESTION_STATUS_LABELS } from "./labels";

const MAX_LENGTH = 200;

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function isQuestionStatus(value: unknown): value is QuestionStatus {
  return typeof value === "string" && value in QUESTION_STATUS_LABELS;
}

function asJson(value: unknown): string {
  const json = JSON.stringify(value) ?? "—";
  return json.length > MAX_LENGTH ? `${json.slice(0, MAX_LENGTH)}…` : json;
}

export function describeRevision(type: RevisionType, before: unknown, after: unknown): string {
  if (type === "status_changed") {
    const from = field(before, "status");
    const to = field(after, "status");
    if (isQuestionStatus(from) && isQuestionStatus(to)) {
      return `${QUESTION_STATUS_LABELS[from]} → ${QUESTION_STATUS_LABELS[to]}`;
    }
  }

  if (type === "answer_added") {
    const text = field(after, "answerText");
    if (typeof text === "string") return `“${text}”`;
  }

  return `${asJson(before)} → ${asJson(after)}`;
}
