"use client";

import type { Ref } from "react";

import type { ReportType } from "../../lib/moderation-types";
import { NOTE_MAX_LENGTH } from "../../lib/report-note";
import type { AnswerKeyItem } from "../../lib/session";
import { TOUCH_TARGET_CLASS } from "./touch-target";

export const REPORT_FAILED_MESSAGE = "Gönderilemedi, tekrar dener misin?";
export const REPORT_DONE_MESSAGE = "Bildirildi, teşekkürler.";

export const REPORT_LABELS: Record<ReportType, string> = {
  alt_answer_valid: "Yazdığım da doğruydu",
  wrong_answer: "Kabul edilen cevap yanlış",
  bad_clue: "Soru bozuk veya anlaşılmıyor",
  inappropriate: "Uygunsuz içerik",
};

/**
 * What the note field asks for, per type. Each says the note is optional, and
 * the one for "Yazdığım da doğruydu" says the answer itself is already saved:
 * that answer is kept with the report (`user_typed_answer`), so the note is the
 * place for WHY it should count, not for typing it again.
 */
export const NOTE_PLACEHOLDERS: Record<ReportType, string> = {
  alt_answer_valid:
    "Neden doğru olmalıydı? (isteğe bağlı, cevabın kayıtlı)",
  wrong_answer: "Kabul edilen cevap neden yanlış? (isteğe bağlı)",
  bad_clue: "Kısaca ne sorunlu? (isteğe bağlı)",
  inappropriate: "Kısaca ne sorunlu? (isteğe bağlı)",
};

/**
 * "Yazdığım da doğruydu" ancak gerçekten bir şey yazıp yanlış sayıldıysa
 * anlamlı. Pas geçilen veya boş bırakılan soruda itiraz edecek cevap yok.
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

/**
 * Şikâyet isteğini gönderir; ağ hatası fırlatırsa yakalayıp `false` döner,
 * böylece arayüz "gönderiliyor"da takılı kalmak yerine hata metnini gösterir.
 */
export async function postReport(
  input: {
    sessionId: number;
    questionId: number;
    type: ReportType;
    note: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildReportRequest(input)),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type RowReportState = {
  open: boolean;
  type: ReportType | null;
  note: string;
  sending: boolean;
  failed: boolean;
  done: boolean;
};

export const INITIAL_ROW_REPORT_STATE: RowReportState = {
  open: false,
  type: null,
  note: "",
  sending: false,
  failed: false,
  done: false,
};

export type ReportFormProps = {
  questionId: number;
  options: ReportType[];
  type: ReportType | null;
  note: string;
  sending: boolean;
  failed: boolean;
  /** Form açılınca ilk seçeneğe odak verilir (bkz. play-wiring.ts). */
  firstOptionRef?: Ref<HTMLInputElement>;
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
  firstOptionRef,
  onTypeChange,
  onNoteChange,
  onSend,
  onCancel,
}: ReportFormProps) {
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
        {options.map((t, index) => (
          <label
            key={t}
            className="flex min-h-11 cursor-pointer items-center gap-xs text-sm text-foreground"
          >
            <input
              type="radio"
              name={`report-${questionId}`}
              checked={type === t}
              onChange={() => onTypeChange(t)}
              ref={index === 0 ? firstOptionRef : undefined}
              className={`report-radio shrink-0 ${TOUCH_TARGET_CLASS}`}
            />
            <span className="min-w-0 break-words">{REPORT_LABELS[t]}</span>
          </label>
        ))}
      </div>

      {type ? (
        <textarea
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          maxLength={NOTE_MAX_LENGTH}
          rows={2}
          aria-label={NOTE_PLACEHOLDERS[type]}
          placeholder={NOTE_PLACEHOLDERS[type]}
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
          Gönder
        </button>
        <button
          type="button"
          aria-disabled={sending}
          onClick={handleCancel}
          className={`inline-flex cursor-pointer items-center px-sm text-sm font-bold text-accent hover:underline aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          Vazgeç
        </button>
      </div>

      {failed ? (
        <p role="alert" className="text-danger text-sm">
          {REPORT_FAILED_MESSAGE}
        </p>
      ) : null}
    </div>
  );
}

