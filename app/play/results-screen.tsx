import type { Ref } from "react";
import Link from "next/link";

import { normalizeAnswer } from "../../db/normalize";
import type { ReportType } from "../../lib/moderation-types";
import type { AnswerKeyItem } from "../../lib/session";
import { DEFAULT_LOCALE, TEXTS, upperCase, type Locale } from "../../lib/texts";
import { StaticPlate, type StaticPlateState } from "./plate";
import {
  INITIAL_ROW_REPORT_STATE,
  ReportForm,
  reportOptions,
  type RowReportState,
} from "./report-controls";
import { TOUCH_TARGET_CLASS } from "./touch-target";

/** Ekran okuyucuya plaka durumunu sözcükle söyleyen Türkçe sonuç etiketleri. */
export const OUTCOME_SR_WORDS: Record<AnswerKeyItem["outcome"], string> =
  TEXTS.tr.results.outcomeWords;

export function outcomeToPlateState(outcome: AnswerKeyItem["outcome"]): StaticPlateState {
  switch (outcome) {
    case "correct":
    case "wrong":
    case "passed":
      return outcome;
    case "unanswered":
      return "idle";
  }
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = String(safe % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

export function rowOutcomeNote(
  item: Pick<AnswerKeyItem, "outcome" | "submittedAnswer" | "correctAnswer">,
  locale: Locale = DEFAULT_LOCALE,
): string | null {
  const t = TEXTS[locale].results;
  switch (item.outcome) {
    case "wrong":
      return item.submittedAnswer ? t.youWrote(item.submittedAnswer) : null;
    case "passed":
      return t.passedNote;
    case "unanswered":
      return t.unansweredNote;
    case "correct":
      // Kanonik cevabı birebir yazdıysa not yok; kabul edilen bir alternatif
      // yazdıysa oyuncunun kendi yazdığı görünür (bkz. db/normalize.ts).
      if (!item.submittedAnswer || !item.correctAnswer) return null;
      return normalizeAnswer(item.submittedAnswer) === normalizeAnswer(item.correctAnswer)
        ? null
        : t.youWrote(item.submittedAnswer);
  }
}

export type ReportHandlers = {
  onOpen: (questionId: number) => void;
  onCancel: (questionId: number) => void;
  onTypeChange: (questionId: number, type: ReportType) => void;
  onNoteChange: (questionId: number, note: string) => void;
  onSend: (item: AnswerKeyItem) => void;
};

const NOOP_REPORT_HANDLERS: ReportHandlers = {
  onOpen: () => {},
  onCancel: () => {},
  onTypeChange: () => {},
  onNoteChange: () => {},
  onSend: () => {},
};

/**
 * Şikâyet satırının odak hedefleri. ResultsScreen ref'leri buraya takar;
 * odak geçişlerini PlayClient'ın bağlantısı uygular (bkz. play-wiring.ts):
 * açılınca ilk seçeneğe, iptal edince "Bildir" düğmesine, gönderilince
 * teşekkür metnine (duyurulur) odak gider.
 */
export type ReportRowRefs = {
  trigger: (questionId: number) => Ref<HTMLButtonElement> | undefined;
  firstOption: (questionId: number) => Ref<HTMLInputElement> | undefined;
  thanks: (questionId: number) => Ref<HTMLParagraphElement> | undefined;
};

const NOOP_REPORT_ROW_REFS: ReportRowRefs = {
  trigger: () => undefined,
  firstOption: () => undefined,
  thanks: () => undefined,
};

export type ResultsScreenProps = {
  correctCount: number;
  wrongCount: number;
  passCount: number;
  durationSeconds: number;
  answerKey: AnswerKeyItem[];
  onPlayAgain: () => void;
  playAgainBusy?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  reports?: Record<number, RowReportState>;
  reportHandlers?: ReportHandlers;
  reportRefs?: ReportRowRefs;
  /** Oyunun dili; verilmezse Türkçe. */
  locale?: Locale;
  /** False for guests: no report buttons, one sign-in link instead. */
  canReport?: boolean;
};

/**
 * Oyun bittiğinde gösterilen sonuç ekranı. Hook içermez (alt bileşenleri de
 * öyle): düz fonksiyon olarak çağrılıp tüm satırları, plakaları ve açılan
 * şikâyet formları DOM kurulmadan test edilebilir.
 */
export function ResultsScreen({
  correctCount,
  wrongCount,
  passCount,
  durationSeconds,
  answerKey,
  onPlayAgain,
  playAgainBusy = false,
  headingRef,
  reports = {},
  reportHandlers = NOOP_REPORT_HANDLERS,
  reportRefs = NOOP_REPORT_ROW_REFS,
  locale = DEFAULT_LOCALE,
  canReport = true,
}: ResultsScreenProps) {
  const t = TEXTS[locale].results;
  function handlePlayAgain() {
    if (playAgainBusy) return;
    onPlayAgain();
  }

  return (
    <main
      lang={TEXTS[locale].lang}
      className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg"
    >
      <header className="flex w-full flex-col items-start gap-sm pt-sm sm:pt-md">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className={`font-display text-5xl font-bold leading-none tracking-tight tabular-nums sm:text-6xl ${TOUCH_TARGET_CLASS}`}
        >
          {t.headline(correctCount)}
        </h1>

        <p className="text-base tabular-nums text-foreground">
          {t.summary(wrongCount, passCount, formatDuration(durationSeconds))}
        </p>

        <div className="flex flex-wrap items-center gap-md pt-xs">
          <button
            type="button"
            onClick={handlePlayAgain}
            aria-disabled={playAgainBusy}
            className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            {t.playAgain}
          </button>
          <Link
            href="/"
            className={`inline-flex items-center px-sm font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
          >
            {t.home}
          </Link>
        </div>
      </header>

      <ul className="flex w-full flex-col">
        {answerKey.map((item) =>
          renderResultRow(
            item,
            reports[item.questionId] ?? INITIAL_ROW_REPORT_STATE,
            reportHandlers,
            reportRefs,
            locale,
            canReport,
          ),
        )}
      </ul>

      {canReport ? null : (
        <Link
          href="/giris"
          className={`inline-flex items-center text-sm font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
        >
          {t.signInToReport}
        </Link>
      )}
    </main>
  );
}

function renderResultRow(
  item: AnswerKeyItem,
  rowReport: RowReportState,
  handlers: ReportHandlers,
  refs: ReportRowRefs,
  locale: Locale,
  canReport: boolean,
) {
  const t = TEXTS[locale].results;
  const note = rowOutcomeNote(item, locale);

  return (
    <li key={item.letter} className="border-t border-border py-3.5">
      <div className="flex items-start gap-md">
        {StaticPlate({
          letter: item.letter,
          state: outcomeToPlateState(item.outcome),
          srOutcome: t.outcomeWords[item.outcome],
          locale,
        })}

        {/* Form ve teşekkür metni clue ile aynı metin sütununda: plakanın
            sağındaki sütunla hizalanır, satır genişliğinde değil. */}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {item.correctAnswer ? (
            <p className="font-bold break-words text-foreground">{item.correctAnswer}</p>
          ) : null}
          <p className="text-sm break-words text-foreground">{item.clue}</p>
          {note ? <p className="text-sm break-words text-muted">{note}</p> : null}

          {rowReport.done ? (
            <p
              ref={refs.thanks(item.questionId)}
              tabIndex={-1}
              className={`mt-xs text-sm text-muted ${TOUCH_TARGET_CLASS}`}
            >
              {TEXTS[locale].report.done}
            </p>
          ) : rowReport.open ? (
            ReportForm({
              questionId: item.questionId,
              options: reportOptions(item),
              type: rowReport.type,
              note: rowReport.note,
              sending: rowReport.sending,
              failed: rowReport.failed,
              retryAfterSeconds: rowReport.retryAfterSeconds,
              locale,
              firstOptionRef: refs.firstOption(item.questionId),
              onTypeChange: (type) => handlers.onTypeChange(item.questionId, type),
              onNoteChange: (nextNote) => handlers.onNoteChange(item.questionId, nextNote),
              onSend: () => handlers.onSend(item),
              onCancel: () => handlers.onCancel(item.questionId),
            })
          ) : null}
        </div>

        {canReport && !rowReport.open && !rowReport.done ? (
          <button
            type="button"
            onClick={() => handlers.onOpen(item.questionId)}
            aria-label={t.reportLabel(upperCase(item.letter, locale))}
            ref={refs.trigger(item.questionId)}
            className={`inline-flex shrink-0 cursor-pointer items-center justify-end px-xs text-sm font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
          >
            {t.report}
          </button>
        ) : null}
      </div>
    </li>
  );
}
