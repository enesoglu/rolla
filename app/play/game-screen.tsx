import type { Ref } from "react";

import { tallyRing, type RingState } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { AnswerForm, type AnswerFormProps } from "./answer-form";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { ScoreLine } from "./score-line";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type GameScreenProps = {
  /** Game locale; defaults to Turkish. Sets `lang` on the main area. */
  locale?: Locale;
  minutes: string;
  seconds: string;
  muted: boolean;
  onToggleMuted: () => void;
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** Keyboard open: single-row strip instead of loop (see compact-view.ts). */
  compact?: boolean;
  trackRef?: Ref<HTMLDivElement>;
  /** null: no letters left to play. */
  answerForm: AnswerFormProps | null;
  /**
   * When finishing the game fails (see lib/finish-flow.ts): message and manual
   * retry; null otherwise. `busy`: retry is in flight.
   */
  finishFailure: { message: string; busy: boolean; onRetry: () => void } | null;
};

/**
 * All markup for the in-game screen in one place. State lives in PlayClient;
 * this component and its children are hook-free so tests can render the full
 * screen and audit every interactive element together (see game-screen.test.tsx).
 * Any new button added here or in child components must meet the touch target floor.
 */
export function GameScreen({
  locale = DEFAULT_LOCALE,
  minutes,
  seconds,
  muted,
  onToggleMuted,
  ring,
  onSelectLetter,
  compact = false,
  trackRef,
  answerForm,
  finishFailure,
}: GameScreenProps) {
  return (
    <main
      lang={TEXTS[locale].lang}
      data-compact={compact || undefined}
      className="game-screen flex min-h-dvh flex-col items-center gap-sm px-xs py-sm sm:gap-md sm:p-lg"
    >
      <div className="loop-width flex w-full items-center justify-between gap-md px-xs">
        <div className="font-display text-2xl font-bold tracking-wide tabular-nums">
          {minutes}:{seconds}
        </div>
        <MuteToggle muted={muted} onToggle={onToggleMuted} locale={locale} />
      </div>

      <ScoreLine {...tallyRing(ring)} locale={locale} />

      <LetterRing
        ring={ring}
        onSelectLetter={onSelectLetter}
        trackRef={trackRef}
        locale={locale}
        clue={answerForm ? answerForm.clue : null}
      />

      {answerForm ? (
        <AnswerForm {...answerForm} locale={locale} />
      ) : (
        <p className="text-muted">{TEXTS[locale].game.noLettersLeft}</p>
      )}

      {finishFailure ? (
        <div className="flex flex-col items-center gap-sm">
          <p role="alert" className="text-danger text-sm">
            {finishFailure.message}
          </p>
          {/*
            Same pattern: aria-disabled instead of native disabled (lock in finish-flow).
            Auto-finish (on timer expiry) stops after one failure; this button
            lets the player retry manually.
          */}
          <button
            type="button"
            onClick={finishFailure.onRetry}
            aria-disabled={finishFailure.busy}
            className={`rounded-plate border border-border bg-surface px-md py-sm font-semibold aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            {TEXTS[locale].game.retry}
          </button>
        </div>
      ) : null}
    </main>
  );
}
