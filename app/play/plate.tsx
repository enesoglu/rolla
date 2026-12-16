import type { CSSProperties } from "react";

import type { LetterStatus } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, upperCase, type Locale } from "../../lib/texts";
import { TOUCH_TARGET_CLASS } from "./touch-target";

export type PlateState = "idle" | "current" | "correct" | "wrong" | "passed" | "not-in-game";

export function ringStatusToPlateState(status: LetterStatus | undefined): PlateState {
  switch (status) {
    case "active":
      return "current";
    case "idle":
    case "correct":
    case "wrong":
    case "passed":
      return status;
    case undefined:
      return "not-in-game";
  }
}

export type PlateProps = {
  letter: string;
  state: PlateState;
  onSelect: (letter: string) => void;
  /** Locale for uppercase and screen-reader label; defaults to Turkish. */
  locale?: Locale;
  className?: string;
  style?: CSSProperties;
  plateKey?: string;
};

/**
 * Enamel letter plate. Hook-free; can also be called as a plain function.
 *
 * State is never conveyed by color alone:
 * - correct: top-right tick mark
 * - wrong: diagonal stroke behind the letter
 * - passed: top-right hollow dot
 * - current: double enamel rim + bottom underline and aria-current
 * - not-in-game: dashed border and disabled
 */
export function Plate({
  letter,
  state,
  onSelect,
  locale = DEFAULT_LOCALE,
  className,
  style,
  plateKey,
}: PlateProps) {
  const displayLetter = upperCase(letter, locale);
  const isNotInGame = state === "not-in-game";
  const classes = [
    "plate",
    `plate--${state}`,
    TOUCH_TARGET_CLASS,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      key={plateKey}
      type="button"
      disabled={isNotInGame}
      aria-current={state === "current"}
      aria-label={`${displayLetter}, ${TEXTS[locale].game.plateStates[state]}`}
      data-state={state}
      onClick={() => onSelect(letter)}
      style={style}
      className={classes}
    >
      {renderStateMark(state)}
      <span className="plate-letter relative z-10">{displayLetter}</span>
    </button>
  );
}

export type StaticPlateState = "idle" | "current" | "correct" | "wrong" | "passed";

export type StaticPlateProps = {
  letter: string;
  state: StaticPlateState;
  /**
   * Outcome word for screen readers (e.g., "doğru", "yanlış").
   * When omitted, the plate is purely decorative and hidden from screen readers.
   */
  srOutcome?: string;
  /** Locale for uppercase; defaults to Turkish. */
  locale?: Locale;
  className?: string;
  plateKey?: string;
};

/**
 * Non-button enamel letter plate (for wordmark and result rows): draws the same
 * state marks as Plate, except it is not clickable. Hook-free; callable as a
 * plain function.
 */
export function StaticPlate({
  letter,
  state,
  srOutcome,
  locale = DEFAULT_LOCALE,
  className,
  plateKey,
}: StaticPlateProps) {
  const displayLetter = upperCase(letter, locale);
  const classes = ["plate", `plate--${state}`, "h-11 w-11 shrink-0", className ?? ""]
    .filter(Boolean)
    .join(" ");

  if (!srOutcome) {
    return (
      <span key={plateKey} aria-hidden="true" data-state={state} className={classes}>
        {renderStateMark(state)}
        <span className="plate-letter relative z-10">{displayLetter}</span>
      </span>
    );
  }

  return (
    <span key={plateKey} data-state={state} className={classes}>
      {renderStateMark(state)}
      <span className="plate-letter relative z-10">{displayLetter}</span>
      <span className="sr-only">{`, ${srOutcome}`}</span>
    </span>
  );
}

function renderStateMark(state: PlateState) {
  switch (state) {
    case "correct":
      return (
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          aria-hidden="true"
          data-mark="tick"
          className="pointer-events-none absolute top-1 right-1 z-10"
        >
          <path
            d="M2 6.5L4.8 9.2L10 3"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "wrong":
      return (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          data-mark="diagonal"
          className="pointer-events-none absolute inset-1 z-0"
        >
          <line
            x1="4"
            y1="20"
            x2="20"
            y2="4"
            stroke="currentColor"
            // At least 3:1 measured against the red background (in both themes: plate
            // colors do not vary by theme). At 35% it stayed ~2.5:1 so the mark
            // relied on color alone. The letter (z-10, full opacity) stays legible.
            strokeOpacity="0.7"
            strokeWidth="2.25"
            strokeLinecap="round"
          />
        </svg>
      );
    case "passed":
      return (
        <svg
          width="10"
          height="10"
          viewBox="0 0 12 12"
          aria-hidden="true"
          data-mark="hollow-dot"
          className="pointer-events-none absolute top-1 right-1 z-10"
        >
          <circle cx="6" cy="6" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );
    case "current":
      return (
        <svg
          width="14"
          height="4"
          viewBox="0 0 14 4"
          aria-hidden="true"
          data-mark="current"
          className="pointer-events-none absolute bottom-1 z-10"
        >
          <line
            x1="2"
            y1="2"
            x2="12"
            y2="2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    // Dashed border and empty plate are marks in themselves.
    case "not-in-game":
    case "idle":
      return null;
  }
}

export type EmptyPlateProps = {
  className?: string;
  style?: CSSProperties;
  plateKey?: string;
};

/** Empty enamel plate filling trailing perimeter slots for alphabets under 26 letters. */
export function EmptyPlate({ className, style, plateKey }: EmptyPlateProps) {
  const classes = ["plate", "plate--empty", className ?? ""].filter(Boolean).join(" ");
  return <div key={plateKey} aria-hidden="true" data-state="empty" style={style} className={classes} />;
}
