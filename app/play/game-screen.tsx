import type { Ref } from "react";

import { ALPHABETS } from "../../lib/alphabet";
import { isActiveStatus, tallyRing, type RingState } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { AppHeader } from "../app-header";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { AnswerForm, type AnswerFeedback, type AnswerFormProps } from "./answer-form";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { ScoreLine } from "./score-line";
import { TOUCH_TARGET_CLASS } from "./touch-target";

export type FinishConfirmProps = {
  open: boolean;
  unseenCount: number;
  busy?: boolean;
  dialogRef?: Ref<HTMLDivElement>;
  stayButtonRef?: Ref<HTMLButtonElement>;
  onStay: () => void;
  onConfirm: () => void;
};

export type GameScreenProps = {
  /** Game locale; defaults to Turkish. Sets `lang` on the main area. */
  locale?: Locale;
  minutes: string;
  seconds: string;
  /** Fraction of remaining time in [0, 1] for the progress bar. */
  remainingRatio?: number;
  /** True during the final seconds (<= 15 s): turns bar yellow and announces "Son saniyeler". */
  isLastSeconds?: boolean;
  muted: boolean;
  onToggleMuted: () => void;
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** Keyboard open: single-row strip instead of loop (see compact-view.ts). */
  compact?: boolean;
  trackRef?: Ref<HTMLDivElement>;
  /** null: no letters left to play. */
  answerForm: AnswerFormProps | null;
  /** Brief right/wrong confirmation shown without relying on sound. */
  answerFeedback?: AnswerFeedback | null;
  /** Opens the early-finish confirmation dialog. */
  onRequestFinish?: () => void;
  finishTriggerRef?: Ref<HTMLButtonElement>;
  /** Confirmation dialog state for finishing early. */
  finishConfirm?: FinishConfirmProps | null;
  /**
   * When finishing the game fails (see lib/finish-flow.ts): message and manual
   * retry; null otherwise. `busy`: retry is in flight.
   */
  finishFailure: { message: string; busy: boolean; onRetry: () => void } | null;
};

/**
 * All markup for the in-game screen in one place (desktop 3-column stage,
 * phone loop layout, compact keyboard strip, last-seconds cue, and finish dialog).
 * Hook-free so tests can render the full screen and audit every interactive element together.
 */
export function GameScreen({
  locale = DEFAULT_LOCALE,
  minutes,
  seconds,
  remainingRatio = 1,
  isLastSeconds = false,
  muted,
  onToggleMuted,
  ring,
  onSelectLetter,
  compact = false,
  trackRef,
  answerForm,
  answerFeedback = null,
  onRequestFinish,
  finishTriggerRef,
  finishConfirm = null,
  finishFailure,
}: GameScreenProps) {
  const t = TEXTS[locale].game;
  const tally = tallyRing(ring);
  const alphabet: readonly string[] = ALPHABETS[locale];
  const activeIdx = alphabet.findIndex((letter) => isActiveStatus(ring[letter]));
  const totalLetters = alphabet.length;
  const shownIdx = answerFeedback ? alphabet.indexOf(answerFeedback.letter) : activeIdx;
  const progressCurrent = shownIdx >= 0 ? shownIdx + 1 : totalLetters;
  const clampedRatio = Math.max(0, Math.min(1, remainingRatio));
  const barWidth = `${Math.round(clampedRatio * 100)}%`;
  const barFillClass = isLastSeconds ? "bg-rolla-partner" : "bg-ink";

  const displayedClue = answerFeedback ? answerFeedback.clue : (answerForm?.clue ?? null);
  const displayedLetter = answerFeedback
    ? answerFeedback.letter
    : activeIdx >= 0
      ? alphabet[activeIdx]
      : null;

  const modalOpen = Boolean(finishConfirm?.open);

  return (
    <main
      lang={TEXTS[locale].lang}
      data-compact={compact || undefined}
      className="game-screen flex min-h-dvh flex-col items-center bg-paper text-ink"
    >
      {/* Background content becomes inert while the modal finish dialog is open. */}
      <div
        inert={modalOpen || undefined}
        className="flex w-full flex-1 flex-col items-center"
      >
        {compact ? null : <AppHeader locale={locale} />}

        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-center px-5 pb-5 pt-1 sm:px-8 lg:justify-between lg:px-16 lg:pb-10">
          {/* Phone / tablet / compact top bar: timer + mini score plates + full-width progress bar. */}
          <div
            className={`flex w-full max-w-[var(--loop-width)] flex-col gap-2.5 ${compact ? "" : "lg:hidden"}`}
          >
            <div className="flex w-full items-center justify-between gap-3">
              <div
                data-timer="phone"
                className="text-[48px] font-extrabold leading-none tracking-[-0.03em] tabular-nums"
              >
                {minutes}:{seconds}
              </div>
              <ScoreLine {...tally} locale={locale} layout="inline" />
            </div>
            {/* Screen-reader last-seconds announcement on phone/compact so the cue is never colour-only. */}
            <span role="status" aria-live="polite" className="sr-only">
              {isLastSeconds ? t.lastSeconds : ""}
            </span>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div
                data-timer-bar="true"
                className={`h-full rounded-full ${barFillClass}`}
                style={{ width: barWidth }}
              />
            </div>
          </div>

          {/*
            Center stage:
            - Phone: starts directly under the time bar (`mt-4`), no empty gap between them.
            - Desktop: 3-column layout spanning full 64px-inset width.
          */}
          <div
            className={
              compact
                ? "mt-2 flex w-full flex-1 flex-col items-center"
                : "mt-4 flex w-full flex-col items-center lg:my-auto lg:grid lg:grid-cols-[240px_auto_240px] lg:items-start lg:justify-between lg:gap-8"
            }
          >
            {compact ? null : (
              <div className="hidden flex-col items-start gap-2.5 pt-1 lg:flex">
                <p className="text-[16px] font-medium text-quiet">
                  {isLastSeconds ? t.lastSeconds : t.timeLeft}
                </p>
                <div
                  data-timer="desktop"
                  className="text-[76px] font-extrabold leading-[0.95] tracking-[-0.03em] tabular-nums xl:text-[88px]"
                >
                  {minutes}:{seconds}
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-line">
                  <div
                    data-timer-bar="true"
                    className={`h-full rounded-full ${barFillClass}`}
                    style={{ width: barWidth }}
                  />
                </div>
                <p className="text-[16px] text-quiet tabular-nums">
                  {t.progressDesktop(progressCurrent, totalLetters)}
                </p>
              </div>
            )}

            <div className="flex w-full flex-col items-center">
              <LetterRing
                ring={ring}
                onSelectLetter={onSelectLetter}
                trackRef={trackRef}
                locale={locale}
                clue={displayedClue}
                clueLetter={displayedLetter}
              >
                {answerForm ? (
                  <AnswerForm
                    {...answerForm}
                    locale={locale}
                    compact={compact}
                    progressText={t.progressCompact(progressCurrent, totalLetters)}
                    feedback={answerFeedback}
                  />
                ) : (
                  <p className="text-quiet">{t.noLettersLeft}</p>
                )}
              </LetterRing>

              {finishFailure ? (
                <div className="mt-4 flex flex-col items-center gap-2">
                  <p role="alert" className="text-[15px] font-medium text-error">
                    {finishFailure.message}
                  </p>
                  <button
                    type="button"
                    onClick={finishFailure.onRetry}
                    aria-disabled={finishFailure.busy}
                    className={`${SECONDARY_BUTTON_CLASS} h-12 text-base`}
                  >
                    {t.retry}
                  </button>
                </div>
              ) : null}
            </div>

            {compact ? null : (
              <div className="hidden justify-end pt-1 lg:flex">
                <ScoreLine {...tally} locale={locale} layout="stack" />
              </div>
            )}
          </div>

          {/* Bottom bar: "Oyunu bitir" flush at left margin, speaker icon flush at right margin. */}
          {compact ? null : (
            <div className="mt-auto flex w-full max-w-[var(--loop-width)] items-center justify-between pt-4 lg:mt-0 lg:max-w-none lg:pt-2">
              {onRequestFinish ? (
                <button
                  ref={finishTriggerRef}
                  type="button"
                  onClick={onRequestFinish}
                  className={`inline-flex cursor-pointer items-center justify-center rounded-control text-[16px] font-bold text-ink transition-transform duration-120 ease-brand hover:opacity-75 active:scale-[0.97] lg:h-12 lg:border-2 lg:border-ink lg:bg-paper lg:px-6 ${TOUCH_TARGET_CLASS}`}
                >
                  {t.finishGame}
                </button>
              ) : (
                <span />
              )}
              <MuteToggle muted={muted} onToggle={onToggleMuted} locale={locale} />
            </div>
          )}
        </div>
      </div>

      {/* Early-finish confirmation modal dialog. */}
      {finishConfirm?.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            tabIndex={-1}
            aria-label={t.finishConfirmStay}
            onClick={finishConfirm.onStay}
            className={`fixed inset-0 cursor-default bg-black/50 ${TOUCH_TARGET_CLASS}`}
          />
          <div
            ref={finishConfirm.dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="finish-confirm-title"
            className="relative z-10 w-full max-w-[540px] rounded-[24px] bg-paper p-8 text-ink sm:p-10"
          >
            <h2
              id="finish-confirm-title"
              className="text-[30px] font-extrabold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[36px]"
            >
              {t.finishConfirmTitle}
            </h2>
            <p className="mt-4 text-[17px] leading-[1.45] text-quiet sm:text-[18px]">
              {t.finishConfirmBody(finishConfirm.unseenCount)}
            </p>
            <div className="mt-8 flex flex-col gap-3.5 sm:flex-row sm:items-center">
              <button
                ref={finishConfirm.stayButtonRef}
                type="button"
                onClick={finishConfirm.onStay}
                className={`${PRIMARY_BUTTON_CLASS} h-[56px] w-full text-[17px] sm:w-auto sm:min-w-[196px]`}
              >
                {t.finishConfirmStay}
              </button>
              <button
                type="button"
                onClick={finishConfirm.onConfirm}
                aria-disabled={finishConfirm.busy ?? false}
                className={`${SECONDARY_BUTTON_CLASS} h-[56px] w-full text-[17px] sm:w-auto sm:min-w-[116px]`}
              >
                {t.finishConfirmEnd}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
