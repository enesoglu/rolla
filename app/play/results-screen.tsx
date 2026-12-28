import type { Ref } from "react";
import Link from "next/link";

import { normalizeAnswer } from "../../db/normalize";
import type { ReportType } from "../../lib/moderation-types";
import type { AnswerKeyItem } from "../../lib/session";
import { DEFAULT_LOCALE, localePath, TEXTS, upperCase, type Locale } from "../../lib/texts";
import { AppHeader } from "../app-header";
import { INK_LINK_CLASS, PRIMARY_BUTTON_CLASS } from "../ui-classes";
import { StaticPlate, type StaticPlateState } from "./plate";
import {
  INITIAL_ROW_REPORT_STATE,
  ReportForm,
  reportOptions,
  type RowReportState,
} from "./report-controls";
import { TOUCH_TARGET_CLASS } from "./touch-target";

export type ResultsFilter = "wrong-and-passed" | "correct" | "all";

/**
 * Filters result rows for the results tabs.
 * `wrong-and-passed` includes wrong, passed, and unanswered clues so nothing missed is hidden.
 */
export function filterAnswerKey(
  answerKey: readonly AnswerKeyItem[],
  filter: ResultsFilter,
): AnswerKeyItem[] {
  switch (filter) {
    case "wrong-and-passed":
      return answerKey.filter(
        (item) =>
          item.outcome === "wrong" ||
          item.outcome === "passed" ||
          item.outcome === "unanswered",
      );
    case "correct":
      return answerKey.filter((item) => item.outcome === "correct");
    case "all":
      return [...answerKey];
  }
}

/** Default filter when a game ends: focus on wrong/passed unless the player got everything right. */
export function defaultResultsFilter(answerKey: readonly AnswerKeyItem[]): ResultsFilter {
  return filterAnswerKey(answerKey, "wrong-and-passed").length > 0 ? "wrong-and-passed" : "all";
}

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
 * Focus targets for a report row. ResultsScreen attaches refs here;
 * PlayClient's wiring applies focus transitions (see play-wiring.ts):
 * opening focuses the first option, cancelling focuses the report trigger,
 * and submitting focuses the thank-you text (announced).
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
  /** True on phone viewports where the report form opens as a modal bottom sheet; false on desktop side panel. */
  reportModal?: boolean;
  /** Container ref for the open phone report modal sheet (used for Tab focus trapping). */
  reportDialogRef?: Ref<HTMLDivElement>;
  reportPanelRef?: Ref<HTMLElement>;
  /** Active list filter. Defaults to `"all"` when uncontrolled. */
  filter?: ResultsFilter;
  activeFilterRef?: Ref<HTMLButtonElement>;
  onFilterChange?: (filter: ResultsFilter) => void;
  /** Game locale; defaults to Turkish. */
  locale?: Locale;
  /** False for guests: no report buttons, one sign-in link instead. */
  canReport?: boolean;
};

function FlagIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  );
}

/**
 * Results screen with overview plate strip, filters, and reporting.
 * On desktop the report form opens as a non-modal side panel beside the usable list;
 * on phone it opens as a modal bottom sheet that traps focus and marks the background inert.
 * Hook-free so every row, filter, plate and report form can be tested without a DOM.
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
  reportModal = false,
  reportDialogRef,
  reportPanelRef,
  filter = "all",
  activeFilterRef,
  onFilterChange,
  locale = DEFAULT_LOCALE,
  canReport = true,
}: ResultsScreenProps) {
  const t = TEXTS[locale].results;
  function handlePlayAgain() {
    if (playAgainBusy) return;
    onPlayAgain();
  }

  const visibleRows = filterAnswerKey(answerKey, filter);
  const openReportItem =
    answerKey.find((item) => {
      const state = reports[item.questionId];
      return state?.open && !state.done;
    }) ?? null;
  const openReportState = openReportItem
    ? (reports[openReportItem.questionId] ?? INITIAL_ROW_REPORT_STATE)
    : null;

  const sheetModalOpen = Boolean(openReportItem && reportModal);

  const filters: { id: ResultsFilter; label: string }[] = [
    { id: "wrong-and-passed", label: t.filterWrongAndPassed },
    { id: "correct", label: t.filterCorrect },
    { id: "all", label: t.filterAll },
  ];

  const reportFormElement =
    openReportItem && openReportState
      ? ReportForm({
          questionId: openReportItem.questionId,
          options: reportOptions(openReportItem),
          type: openReportState.type,
          note: openReportState.note,
          sending: openReportState.sending,
          failed: openReportState.failed,
          retryAfterSeconds: openReportState.retryAfterSeconds,
          locale,
          letter: openReportItem.letter,
          plateState: outcomeToPlateState(openReportItem.outcome),
          firstOptionRef: reportRefs.firstOption(openReportItem.questionId),
          onTypeChange: (type) => reportHandlers.onTypeChange(openReportItem.questionId, type),
          onNoteChange: (nextNote) =>
            reportHandlers.onNoteChange(openReportItem.questionId, nextNote),
          onSend: () => reportHandlers.onSend(openReportItem),
          onCancel: () => reportHandlers.onCancel(openReportItem.questionId),
        })
      : null;

  return (
    <main lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      {/* On phones, the page behind the open report sheet becomes inert; on desktop it stays interactive. */}
      <div inert={sheetModalOpen || undefined} className="flex flex-1 flex-col">
        <AppHeader locale={locale} />

        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-5 pb-6 pt-2 sm:px-8 lg:grid lg:grid-cols-[1fr_auto] lg:content-start lg:gap-y-7 lg:px-16 lg:pb-12">
          <header className="flex flex-col items-start gap-2.5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className={`text-[56px] font-extrabold leading-[0.98] tracking-[-0.035em] text-ink tabular-nums sm:text-[72px] lg:text-[96px] ${TOUCH_TARGET_CLASS}`}
            >
              {t.headline(correctCount)}
            </h1>

            <p className="text-[17px] tabular-nums text-quiet sm:text-[20px] lg:text-[22px]">
              {t.summary(wrongCount, passCount, formatDuration(durationSeconds))}
            </p>
          </header>

          {/* Single actions block: pinned to bottom on phone, top-right on desktop. */}
          <div className="order-last mt-auto flex w-full flex-col items-center gap-1.5 pt-4 lg:order-none lg:mt-0 lg:w-auto lg:pt-2">
            <button
              type="button"
              onClick={handlePlayAgain}
              aria-disabled={playAgainBusy}
              className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] lg:w-auto lg:min-w-[224px]`}
            >
              {t.playAgain}
            </button>
            <Link href={localePath("/", locale)} className={INK_LINK_CLASS}>
              {t.home}
            </Link>
          </div>

          {/* Result overview strip: 13 × 2 on phones (24 px plates), full-width single row on desktop. */}
          {answerKey.length > 0 && !openReportItem ? (
            <div
              aria-hidden="true"
              className="grid w-full grid-cols-13 gap-1 sm:gap-1.5 lg:col-span-2 lg:flex lg:flex-nowrap lg:gap-1.5"
            >
              {answerKey.map((item) =>
                StaticPlate({
                  plateKey: `strip-${item.letter}`,
                  letter: item.letter,
                  state: outcomeToPlateState(item.outcome),
                  locale,
                  mini: true,
                  className:
                    "aspect-square h-auto w-full text-[11px] sm:text-[13px] lg:min-w-0 lg:flex-1 lg:text-[18px]",
                }),
              )}
            </div>
          ) : null}

          {/* Filter bar (• Yanlış ve pas | Doğru | Hepsi). */}
          <div
            role="group"
            aria-label={t.filterGroupLabel}
            className="flex flex-wrap items-center gap-6 sm:gap-7 lg:col-span-2"
          >
            {filters.map(({ id, label }) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  ref={active ? activeFilterRef : undefined}
                  aria-pressed={active}
                  onClick={() => onFilterChange?.(id)}
                  className={`inline-flex cursor-pointer items-center gap-2 text-[17px] transition-colors lg:text-[18px] ${
                    active ? "font-bold text-ink" : "font-medium text-quiet hover:text-ink"
                  } ${TOUCH_TARGET_CLASS}`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-full bg-accent-text"
                    />
                  ) : null}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* List + desktop non-modal side panel. */}
          <div
            className={
              openReportItem && !reportModal
                ? "flex w-full flex-col gap-6 lg:col-span-2 lg:grid lg:grid-cols-[1fr_minmax(420px,540px)] lg:items-start lg:gap-12"
                : "w-full lg:col-span-2"
            }
          >
            {visibleRows.length > 0 ? (
              <ul
                className={
                  openReportItem && !reportModal
                    ? "flex w-full flex-col"
                    : "grid w-full grid-cols-1 lg:grid-cols-2 lg:gap-x-14"
                }
              >
                {visibleRows.map((item) =>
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
            ) : (
              <p className="border-t border-line py-6 text-base text-quiet">{t.filterEmpty}</p>
            )}

            {/* Desktop side panel: non-modal region so the list beside it stays usable. */}
            {openReportItem && !reportModal && reportFormElement ? (
              <aside
                ref={reportPanelRef}
                role="region"
                aria-label={TEXTS[locale].report.heading}
                className="w-full rounded-[24px] border-2 border-ink bg-paper p-6 text-ink lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:p-8"
              >
                {reportFormElement}
              </aside>
            ) : null}
          </div>

          {canReport ? null : (
            <Link
              href={localePath("/login", locale)}
              className={`${INK_LINK_CLASS} text-accent-text lg:col-span-2`}
            >
              {t.signInToReport}
            </Link>
          )}
        </div>
      </div>

      {/* Phone modal bottom sheet: sits outside the inert background container and traps focus. */}
      {openReportItem && reportModal && reportFormElement ? (
        <div className="fixed inset-0 z-50 flex items-end">
          <button
            type="button"
            tabIndex={-1}
            aria-label={TEXTS[locale].report.cancel}
            onClick={() => reportHandlers.onCancel(openReportItem.questionId)}
            className={`fixed inset-0 cursor-default bg-black/50 ${TOUCH_TARGET_CLASS}`}
          />
          <div
            ref={reportDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={TEXTS[locale].report.heading}
            className="relative z-10 w-full rounded-t-[24px] bg-paper px-5 pb-8 pt-3 text-ink"
          >
            <div aria-hidden="true" className="mx-auto mb-5 h-1 w-10 rounded-full bg-line" />
            {reportFormElement}
          </div>
        </div>
      ) : null}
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
    <li key={item.letter} id={`result-${item.questionId}`} className="border-t border-line py-5">
      <div className="flex items-start gap-4">
        {StaticPlate({
          letter: item.letter,
          state: outcomeToPlateState(item.outcome),
          srOutcome: t.outcomeWords[item.outcome],
          locale,
          className: "h-11 w-11 lg:h-12 lg:w-12",
        })}

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {item.correctAnswer ? (
            <p className="break-words text-[19px] font-extrabold leading-snug text-ink lg:text-[21px]">
              {item.correctAnswer}
            </p>
          ) : null}
          <p className="break-words text-[15px] leading-[1.4] text-quiet lg:text-[16px]">
            {item.clue}
          </p>
          {note ? (
            <p className="mt-1 break-words text-[15px] font-bold text-ink lg:text-[16px]">
              {note}
            </p>
          ) : null}

          {rowReport.done ? (
            <p
              ref={refs.thanks(item.questionId)}
              tabIndex={-1}
              className={`mt-1 text-[15px] text-quiet ${TOUCH_TARGET_CLASS}`}
            >
              {TEXTS[locale].report.done}
            </p>
          ) : null}
        </div>

        {canReport && !rowReport.open && !rowReport.done ? (
          <button
            type="button"
            onClick={() => handlers.onOpen(item.questionId)}
            aria-label={t.reportLabel(upperCase(item.letter, locale))}
            ref={refs.trigger(item.questionId)}
            className={`inline-flex shrink-0 cursor-pointer items-center justify-end text-quiet transition-colors hover:text-ink ${TOUCH_TARGET_CLASS}`}
          >
            <FlagIcon />
            <span className="sr-only">{t.report}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}
