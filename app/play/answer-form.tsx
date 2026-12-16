import type { FormEvent, KeyboardEvent, MouseEvent, RefObject } from "react";

import { ANSWER_MAX_LENGTH } from "../../lib/answer-length";
import type { SingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { CLUE_ID } from "./letter-ring";
import { TOUCH_TARGET_CLASS } from "./touch-target";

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
};

/**
 * Answer box and all of its input paths (Enter, Tab, Pas, Gönder). Deliberately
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
}: AnswerFormProps) {
  const t = TEXTS[locale].game;
  /**
   * Losing input focus on phones closes the keyboard, jumps the layout, and
   * forces the user to tap the box again on every question. Focus is applied
   * twice: BEFORE the request, on the synchronous call stack of the gesture (iOS
   * only reopens the keyboard via focus() inside the gesture), and AFTER — but
   * only if the game this answer belongs to is still live. Both are no-ops if
   * the input already has focus.
   *
   * Any input arriving while a request is in flight (Gönder, Pas, Enter, Tab)
   * is ignored by `flight`: no second request starts. The lock is released on
   * both success and error. Focus is still applied on an ignored tap (first
   * line) so the keyboard stays open, while the post-request focus is
   * conditional since nothing ran.
   */
  async function resolveKeepingFocus(answer: string) {
    inputRef.current?.focus();
    let roundStillLive = true;
    await flight.run(async () => {
      try {
        roundStillLive = await onResolve(answer);
      } finally {
        // If `onResolve` throws, the game is still live: keep the keyboard open.
        if (roundStillLive) inputRef.current?.focus();
      }
    });
  }

  function handleSubmit(e: FormEvent) {
    // Shared path for Gönder and Enter. Buttons are new gesture entry points:
    // the user may have tapped directly without pressing any key yet, so the
    // audio context may not be primed yet — prime before anything else.
    primeAudioContext();
    e.preventDefault();
    return resolveKeepingFocus(answerText);
  }

  /**
   * SINGLE path for passing: both the Pas button and the Tab shortcut go
   * through here with no separate pass logic. Any typed text is ignored and an
   * empty answer is sent.
   */
  function pass() {
    primeAudioContext();
    return resolveKeepingFocus("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      // Browser default Tab moves focus to the next element; here Tab acts as
      // a pass shortcut while keeping focus in the input.
      e.preventDefault();
      return pass();
    }

    // Safari/iOS requires AudioContext.resume() on the synchronous call stack
    // of a real gesture handler — right here, before any await.
    primeAudioContext();
  }

  /**
   * Pressing a button (mousedown from mouse or emulated by touch) moves focus
   * to the button and blurs the input. Preventing default keeps focus on the
   * input while click still fires normally.
   */
  function keepInputFocus(e: MouseEvent) {
    e.preventDefault();
  }

  return (
    <form onSubmit={handleSubmit} className="loop-width flex w-full flex-col items-center gap-sm">
      <input
        ref={inputRef}
        value={answerText}
        onChange={(e) => onAnswerChange(e.target.value)}
        onKeyDown={handleKeyDown}
        // Server's maximum accepted answer length: the input prevents typing longer
        // answers so the player never submits one that would be rejected.
        maxLength={ANSWER_MAX_LENGTH}
        aria-label={t.answerLabel}
        aria-describedby={CLUE_ID}
        className={`w-full rounded-plate border border-border bg-surface px-md py-sm text-base text-foreground ${TOUCH_TARGET_CLASS}`}
        autoComplete="off"
      />
      {/*
        Buttons sit BELOW the answer input at full width: yellow "Pas" first,
        then wider cobalt "Gönder". No fixed pixel widths, so they cannot
        overflow the form width and cause horizontal scrolling.

        While a request is in flight, buttons use aria-disabled: `flight` holds
        the real lock, this is visual only. Native `disabled` is NOT used — a
        disabled button swallows mouse events, which would skip our onMouseDown
        focus guard on the second tap of a double tap and drop input focus
        (closing the phone keyboard). The input is also kept enabled: disabling
        it would close the keyboard.
      */}
      <div className="flex w-full gap-sm">
        <button
          type="button"
          onClick={pass}
          onMouseDown={keepInputFocus}
          aria-disabled={pending}
          className={`flex-1 rounded-plate border border-ink bg-yellow px-md py-sm font-semibold text-ink aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.pass}
        </button>
        {/* Gönder is a submit button: goes through the same form onSubmit as Enter. */}
        <button
          type="submit"
          onMouseDown={keepInputFocus}
          aria-disabled={pending}
          className={`flex-[2] rounded-plate border border-ink bg-cobalt px-md py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.submit}
        </button>
      </div>
      {/* On a failed request the letter does not advance; show why so the player can retry the same question. */}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </form>
  );
}
