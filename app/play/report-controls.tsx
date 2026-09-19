"use client";

import { useState } from "react";

import type { ReportType } from "../../lib/moderation-types";
import { NOTE_MAX_LENGTH } from "../../lib/report-note";
import type { AnswerKeyItem } from "../../lib/session";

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
    "Neden kabul edilmeliydi? (isteğe bağlı — yazdığın cevabı zaten kaydettik, tekrar yazma)",
  wrong_answer: "Kabul edilen cevap neden yanlış? (isteğe bağlı)",
  bad_clue: "Kısaca ne sorunlu? (isteğe bağlı)",
  inappropriate: "Kısaca ne sorunlu? (isteğe bağlı)",
};

/**
 * "Yazdığım da doğruydu" ancak gerçekten bir şey yazıp yanlış sayıldıysa
 * anlamlı. Pas geçilen veya boş bırakılan soruda itiraz edecek cevap yok.
 */
export function reportOptions(item: Pick<AnswerKeyItem, "outcome" | "submittedAnswer">): ReportType[] {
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

export type ReportFormProps = {
  questionId: number;
  options: ReportType[];
  type: ReportType | null;
  note: string;
  sending: boolean;
  failed: boolean;
  onTypeChange: (type: ReportType) => void;
  onNoteChange: (note: string) => void;
  onSend: () => void;
  onCancel: () => void;
};

/**
 * The open form. Hook-free on purpose (like AnswerForm): it can be called as a
 * plain function and its element tree walked in tests without a DOM.
 */
export function ReportForm({
  questionId,
  options,
  type,
  note,
  sending,
  failed,
  onTypeChange,
  onNoteChange,
  onSend,
  onCancel,
}: ReportFormProps) {
  return (
    <div className="mt-sm flex flex-col gap-xs">
      {options.map((t) => (
        <label key={t} className="flex items-center gap-xs text-sm">
          <input
            type="radio"
            name={`report-${questionId}`}
            checked={type === t}
            onChange={() => onTypeChange(t)}
          />
          {REPORT_LABELS[t]}
        </label>
      ))}

      {type ? (
        <textarea
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          maxLength={NOTE_MAX_LENGTH}
          rows={2}
          aria-label={NOTE_PLACEHOLDERS[type]}
          placeholder={NOTE_PLACEHOLDERS[type]}
          className="rounded-md border border-border p-xs text-sm"
        />
      ) : null}

      <div className="flex gap-xs">
        <button
          type="button"
          disabled={!type || sending}
          onClick={onSend}
          className="rounded-md bg-accent px-sm py-xs text-sm text-accent-foreground disabled:opacity-40"
        >
          Gönder
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="text-muted px-sm py-xs text-sm underline"
        >
          Vazgeç
        </button>
      </div>

      {failed ? <p className="text-danger text-sm">Gönderilemedi, tekrar dener misin?</p> : null}
    </div>
  );
}

export function ReportControls({
  sessionId,
  item,
}: {
  sessionId: number;
  item: AnswerKeyItem;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ReportType | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  async function send() {
    if (!type) return;
    setState("sending");
    const res = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        buildReportRequest({ sessionId, questionId: item.questionId, type, note }),
      ),
    });
    setState(res.ok ? "done" : "error");
  }

  if (state === "done") {
    return <p className="text-muted text-sm">Bildirildi, teşekkürler.</p>;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-muted text-sm underline"
      >
        Bir sorun mu var?
      </button>
    );
  }

  return (
    <ReportForm
      questionId={item.questionId}
      options={reportOptions(item)}
      type={type}
      note={note}
      sending={state === "sending"}
      failed={state === "error"}
      onTypeChange={setType}
      onNoteChange={setNote}
      onSend={send}
      onCancel={() => setOpen(false)}
    />
  );
}
