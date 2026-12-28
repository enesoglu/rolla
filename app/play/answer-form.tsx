import type { FormEvent, KeyboardEvent, MouseEvent, RefObject } from "react";

import { ANSWER_MAX_LENGTH } from "../../lib/answer-length";
import type { SingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import { DEFAULT_LOCALE, TEXTS, upperCase, type Locale } from "../../lib/texts";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { CLUE_ID } from "./letter-ring";
import { StaticPlate } from "./plate";
import { TOUCH_TARGET_CLASS } from "./touch-target";

/** Short visual answer confirmation shown without needing sound. */
export type AnswerFeedback = {
  letter: string;
  clue: string;
  typedAnswer: string;
  outcome: "correct" | "wrong";
  nextLetter: string | null;
};

export type AnswerFormProps = {
  clue: string;
  answerText: string;
  onAnswerChange: (value: string) => void;
  /**
   * Resolves an answer. Empty string means pass — the server also treats an
   * empty answer as a pass. Return value means "the game this answer belongs
   * to is still live": if `false` (results arrived, new game started, or page
   * unmounted), focus is NOT returned when finished so a late response from an
   * old game cannot steal focus from the new game's input.
   */
  onResolve: (answer: string) => Promise<boolean>;
  inputRef: RefObject<HTMLInputElement | null>;
  /**
   * Single-flight lock. Lives here and is synchronous: two taps can fit
   * between re-renders, so the `pending` prop alone cannot be trusted.
   */
  flight: SingleFlight;
  /** Render reflection of `flight.busy`; used solely for UI (`aria-disabled`). */
  pending: boolean;
  /** Short message explaining the last request failed; null when none. */
  error: string | null;
  /** Locale for labels and button copy; defaults to Turkish. */
  locale?: Locale;
  /** Compact keyboard-open view. */
  compact?: boolean;
  /** Short progress counter shown in compact mode (e.g. `"10 / 26"`). */
  progressText?: string | null;
  /** Brief right/wrong visual feedback shown above the underline. */
  feedback?: AnswerFeedback | null;
};

/**
 * Answer box and all of its input paths (Enter, Tab, Gönder, Pas). Deliberately
 * hook-free: callable as a plain function whose element tree can be inspected
 * and handlers triggered directly in tests without jsdom.
 */
export function AnswerForm({
  answerText,
  onAnswerChange,
  onResolve,
  inputRef,
  flight,
  pending,
  error,
  locale = DEFAULT_LOCALE,
  compact = false,
  progressText = null,
  feedback = null,
}: AnswerFormProps) {
  const t = TEXTS[locale].game;
  const showingFeedback = Boolean(feedback);
  const mutedButtons = pending || showingFeedback;

  async function resolveKeepingFocus(answer: string) {
    if (showingFeedback) return;
    inputRef.current?.focus();
    let roundStillLive = true;
    await flight.run(async () => {
      try {
        roundStillLive = await onResolve(answer);
      } finally {
        if (roundStillLive) inputRef.current?.focus();
      }
    });
  }

  function handleSubmit(e: FormEvent) {
    primeAudioContext();
    e.preventDefault();
    if (showingFeedback) return Promise.resolve();
    // Only Pas and Tab pass: Enter on an empty box is a slip.
    if (answerText.trim() === "") {
      inputRef.current?.focus();
      return Promise.resolve();
    }
    return resolveKeepingFocus(answerText);
  }

  /**
   * SINGLE path for passing: both the Pas button and the Tab shortcut go
   * through here with no separate pass logic. Any typed text is ignored and an
   * empty answer is sent. Ignored while answer feedback is visible.
   */
  function pass() {
    primeAudioContext();
    if (showingFeedback) return Promise.resolve();
    return resolveKeepingFocus("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      // Always prevent default so Tab keeps focus in the input, even while feedback is shown.
      e.preventDefault();
      if (showingFeedback) return;
      return pass();
    }

    if (e.key === "Enter" && showingFeedback) {
      e.preventDefault();
      return;
    }

    primeAudioContext();
  }

  function keepInputFocus(e: MouseEvent) {
    e.preventDefault();
  }

  const feedbackSubtitle = feedback
    ? feedback.outcome === "correct"
      ? t.feedbackCorrect(feedback.nextLetter ? upperCase(feedback.nextLetter, locale) : null)
      : compact
        ? t.feedbackWrongCompact
        : t.feedbackWrong
    : null;

  const feedbackAnnouncement = feedback
    ? `${feedback.typedAnswer}. ${feedbackSubtitle ?? ""}`.trim()
    : "";

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col items-stretch gap-3.5">
      {/* Permanently mounted live region: only its text changes so screen readers announce every result. */}
      <div role="status" aria-live="polite" className="sr-only">
        {feedbackAnnouncement}
      </div>

      <div className="relative w-full border-b-2 border-ink pb-2">
        {feedback ? (
          <div aria-hidden="true" className="flex items-center gap-3.5">
            {StaticPlate({
              letter: feedback.letter,
              state: feedback.outcome,
              locale,
              className: "h-12 w-12",
            })}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[24px] font-extrabold leading-tight text-ink lg:text-[28px]">
                {feedback.typedAnswer}
              </p>
              <p className="text-[15px] text-quiet lg:text-[16px]">{feedbackSubtitle}</p>
            </div>
          </div>
        ) : null}

        {/*
          Keep the input mounted even during a feedback moment so mobile keyboards
          never close; typing immediately dismisses feedback and enters the next answer.
        */}
        <input
          ref={inputRef}
          value={answerText}
          onChange={(e) => onAnswerChange(e.target.value)}
          onKeyDown={handleKeyDown}
          maxLength={ANSWER_MAX_LENGTH}
          enterKeyHint="send"
          aria-label={t.answerLabel}
          aria-describedby={CLUE_ID}
          className={
            feedback
              ? `absolute inset-0 h-full w-full opacity-0 ${TOUCH_TARGET_CLASS}`
              : `w-full bg-transparent px-0 py-1 text-[34px] font-extrabold leading-[1.15] text-ink caret-[var(--color-accent-text)] focus:outline-none sm:text-[38px] lg:text-[42px] ${TOUCH_TARGET_CLASS}`
          }
          autoComplete="off"
        />
      </div>

      {/*
        Normal mode: primary blue Gönder on the left (wider), secondary outlined Pas on the right.
        Compact keyboard-open mode: letter progress ("10 / 26") on the left, outlined Pas on the right.
      */}
      {compact ? (
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-[16px] font-medium tabular-nums text-quiet">{progressText}</span>
          <button
            type="button"
            onClick={pass}
            onMouseDown={keepInputFocus}
            aria-disabled={mutedButtons}
            className={`${SECONDARY_BUTTON_CLASS} h-[52px] px-8 text-[16px]`}
          >
            {t.pass}
          </button>
        </div>
      ) : (
        <>
          <div className="flex w-full gap-3 pt-1">
            <button
              type="submit"
              onMouseDown={keepInputFocus}
              aria-disabled={mutedButtons}
              className={`${PRIMARY_BUTTON_CLASS} h-[60px] flex-[2] text-[18px]`}
            >
              {t.submit}
            </button>
            <button
              type="button"
              onClick={pass}
              onMouseDown={keepInputFocus}
              aria-disabled={mutedButtons}
              className={`${SECONDARY_BUTTON_CLASS} h-[60px] flex-1 text-[18px]`}
            >
              {t.pass}
            </button>
          </div>
          <p className="hidden text-[15px] text-quiet lg:block">{t.keyboardHint}</p>
        </>
      )}

      {error ? (
        <p role="alert" className="text-[15px] font-medium text-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
