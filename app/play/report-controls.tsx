"use client";

import type { Ref } from "react";

import type { ReportType } from "../../lib/moderation-types";
import { postJson, type RequestFailure, type RequestOptions } from "../../lib/post-json";
import { rateLimitedMessage } from "../../lib/resolve-answer";
import { NOTE_MAX_LENGTH } from "../../lib/report-note";
import type { AnswerKeyItem } from "../../lib/session";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { TOUCH_TARGET_CLASS } from "./touch-target";

// Copy lives in lib/texts.ts; these aliases remain for Turkish defaults.
export const REPORT_FAILED_MESSAGE = TEXTS.tr.report.failed;
export const REPORT_DONE_MESSAGE = TEXTS.tr.report.done;

export const REPORT_LABELS: Record<ReportType, string> = TEXTS.tr.report.labels;

/**
 * What the note field asks for, per type. Each says the note is optional, and
 * the one for "Yazdığım da doğruydu" says the answer itself is already saved:
 * that answer is kept with the report (`user_typed_answer`), so the note is the
 * place for WHY it should count, not for typing it again.
 */
export const NOTE_PLACEHOLDERS: Record<ReportType, string> = TEXTS.tr.report.notePlaceholders;

/**
 * "Yazdığım da doğruydu" only makes sense when something was actually typed and
 * marked wrong. Passed or unanswered questions have no answer to defend.
 */
export function reportOptions(
  item: Pick<AnswerKeyItem, "outcome" | "submittedAnswer">,
): ReportType[] {
  const canClaimAnswer = item.outcome === "wrong" && Boolean(item.submittedAnswer);
  return (Object.keys(REPORT_LABELS) as ReportType[]).filter(
    (t) => t !== "alt_answer_valid" || canClaimAnswer,
  );
}

/**
 * The note is optional for every type, so it goes along whatever the type is;
 * a blank one is left out. The server trims it and enforces its own limit.
 */
export function buildReportRequest(input: {
  sessionId: number;
  questionId: number;
  type: ReportType;
  note: string;
}) {
  const { note, ...rest } = input;
  return { ...rest, note: note.trim() === "" ? undefined : note };
}

/** Single result type of a report request: success or postJson failure. */
export type ReportSendResult = { ok: true } | RequestFailure;

/**
 * /api/report success body: { ok: true, alreadyReported: boolean }.
 * alreadyReported makes no difference to the UI — "already reported" and
 * "reported" have the same outcome (server ignores duplicates quietly).
 */
function parseReportAck(json: unknown): true | null {
  return typeof json === "object" && json !== null &&
    (json as Record<string, unknown>).ok === true
    ? true
    : null;
}

/**
 * Sends a report request. Uses the SAME error path as answer/finish/start
 * requests (see lib/post-json.ts): never throws on network error, timeout,
 * invalid body, or non-OK HTTP; carries retryAfterSeconds on 429.
 */
export async function postReport(
  input: {
    sessionId: number;
    questionId: number;
    type: ReportType;
    note: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ReportSendResult> {
  const result = await postJson("/api/report", buildReportRequest(input), parseReportAck, {
    fetchImpl,
  });
  return result.ok ? { ok: true } : result;
}

export type RowReportState = {
  open: boolean;
  type: ReportType | null;
  note: string;
  sending: boolean;
  failed: boolean;
  /** Wait seconds if the LAST failed attempt got 429; null otherwise. */
  retryAfterSeconds: number | null;
  done: boolean;
};

export const INITIAL_ROW_REPORT_STATE: RowReportState = {
  open: false,
  type: null,
  note: "",
  sending: false,
  failed: false,
  retryAfterSeconds: null,
  done: false,
};

export type ReportFormProps = {
  questionId: number;
  options: ReportType[];
  type: ReportType | null;
  note: string;
  sending: boolean;
  failed: boolean;
  /** Wait seconds if the last attempt got 429; error copy reports it. */
  retryAfterSeconds?: number | null;
  /** Focus moves to the first option when the form opens (see play-wiring.ts). */
  firstOptionRef?: Ref<HTMLInputElement>;
  /** Form copy locale; defaults to Turkish. Sent type values are locale-independent. */
  locale?: Locale;
  onTypeChange: (type: ReportType) => void;
  onNoteChange: (note: string) => void;
  onSend: () => void;
  onCancel: () => void;
};

/**
 * The open form. Hook-free on purpose (like AnswerForm): it can be called as a
 * plain function and its element tree walked in tests without a DOM.
 *
 * Buttons use `aria-disabled` plus an explicit guard in their handlers instead
 * of HTML `disabled`, matching the game answer form rule.
 */
export function ReportForm({
  questionId,
  options,
  type,
  note,
  sending,
  failed,
  retryAfterSeconds,
  firstOptionRef,
  locale = DEFAULT_LOCALE,
  onTypeChange,
  onNoteChange,
  onSend,
  onCancel,
}: ReportFormProps) {
  const t = TEXTS[locale].report;
  const sendDisabled = !type || sending;

  function handleSend() {
    if (sendDisabled) return;
    onSend();
  }

  function handleCancel() {
    if (sending) return;
    onCancel();
  }

  return (
    <div className="mt-sm flex flex-col gap-sm">
      <div className="flex flex-col gap-xs">
        {options.map((option, index) => (
          <label
            key={option}
            className="flex min-h-11 cursor-pointer items-center gap-xs text-sm text-foreground"
          >
            <input
              type="radio"
              name={`report-${questionId}`}
              checked={type === option}
              onChange={() => onTypeChange(option)}
              ref={index === 0 ? firstOptionRef : undefined}
              className={`report-radio shrink-0 ${TOUCH_TARGET_CLASS}`}
            />
            <span className="min-w-0 break-words">{t.labels[option]}</span>
          </label>
        ))}
      </div>

      {type ? (
        <textarea
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          maxLength={NOTE_MAX_LENGTH}
          rows={2}
          aria-label={t.notePlaceholders[type]}
          placeholder={t.notePlaceholders[type]}
          className={`w-full rounded-plate border border-border bg-surface px-md py-sm text-sm text-foreground placeholder:text-muted ${TOUCH_TARGET_CLASS}`}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-sm">
        <button
          type="button"
          aria-disabled={sendDisabled}
          onClick={handleSend}
          className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-md py-sm text-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.send}
        </button>
        <button
          type="button"
          aria-disabled={sending}
          onClick={handleCancel}
          className={`inline-flex cursor-pointer items-center px-sm text-sm font-bold text-accent hover:underline aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.cancel}
        </button>
      </div>

      {failed ? (
        <p role="alert" className="text-danger text-sm">
          {/* On 429, show the wait time instead of generic copy (see lib/resolve-answer.ts). */}
          {retryAfterSeconds !== null && retryAfterSeconds !== undefined
            ? rateLimitedMessage(retryAfterSeconds, locale)
            : t.failed}
        </p>
      ) : null}
    </div>
  );
}

