import type { CSSProperties } from "react";

import type { LetterStatus } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, upperCase, type Locale } from "../../lib/texts";

export type PlateState = StaticPlateState | "active-passed";

export function ringStatusToPlateState(status: LetterStatus | undefined): PlateState {
  switch (status) {
    case "active":
      return "current";
    case "active-passed":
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
  /** Locale for uppercase and screen-reader label; defaults to Turkish. */
  locale?: Locale;
  className?: string;
  style?: CSSProperties;
  plateKey?: string;
};

/**
 * Enamel letter plate of the running game. It shows a state and cannot be
 * pressed: play goes in order. Hook-free; can also be called as a plain function.
 *
 * State is never conveyed by colour alone:
 * - correct: small top-right checkmark (`data-mark="tick"`)
 * - wrong: two corner diagonal segments that never cross the letter (`data-mark="diagonal"`)
 * - passed: small top-right hollow circle (`data-mark="hollow-dot"`)
 * - current: blue with an outer halo ring + `aria-current="true"` (`data-mark="current"`);
 *   a letter that comes round again looks the same and keeps its hollow circle
 * - not-in-game: muted flat surface
 */
export function Plate({
  letter,
  state,
  locale = DEFAULT_LOCALE,
  className,
  style,
  plateKey,
}: PlateProps) {
  const displayLetter = upperCase(letter, locale);
  const appearance = state === "active-passed" ? "current" : state;
  const classes = [
    "plate",
    `plate--${appearance}`,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      key={plateKey}
      role="img"
      aria-current={appearance === "current"}
      aria-label={`${displayLetter}, ${TEXTS[locale].game.plateStates[appearance]}`}
      data-state={state}
      style={style}
      className={classes}
    >
      {renderStateMark(state === "active-passed" ? "passed" : state)}
      <span className="plate-letter relative z-10">{displayLetter}</span>
    </span>
  );
}

export type StaticPlateState = "idle" | "current" | "correct" | "wrong" | "passed" | "not-in-game";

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
  /** Compact 24–44 px variant (result strip / score badges) with tighter inner rim & corner signs. */
  mini?: boolean;
  className?: string;
  style?: CSSProperties;
  plateKey?: string;
};

/**
 * Non-button enamel letter plate (wordmark, score counters, feedback banner,
 * result strip and result rows). Hook-free; callable as a plain function.
 */
export function StaticPlate({
  letter,
  state,
  srOutcome,
  locale = DEFAULT_LOCALE,
  mini = false,
  className,
  style,
  plateKey,
}: StaticPlateProps) {
  const displayLetter = upperCase(letter, locale);
  const classes = [
    "plate",
    `plate--${state}`,
    mini ? "plate--mini" : "h-11 w-11",
    "shrink-0",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  if (!srOutcome) {
    return (
      <span key={plateKey} aria-hidden="true" data-state={state} style={style} className={classes}>
        {renderStateMark(state, mini)}
        <span className="plate-letter relative z-10">{displayLetter}</span>
      </span>
    );
  }

  return (
    <span key={plateKey} data-state={state} style={style} className={classes}>
      {renderStateMark(state, mini)}
      <span className="plate-letter relative z-10">{displayLetter}</span>
      <span className="sr-only">{`, ${srOutcome}`}</span>
    </span>
  );
}

function renderStateMark(state: StaticPlateState, mini = false) {
  const cornerMarkClass = mini ? "plate-mark plate-mark--mini" : "plate-mark";
  switch (state) {
    case "correct":
      return (
        <svg viewBox="0 0 12 12" aria-hidden="true" data-mark="tick" className={cornerMarkClass}>
          <path
            d="M1.8 6.5L4.7 9.4L10.2 2.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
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
          className="plate-mark-diagonal"
        >
          {/*
            Two short corner segments strictly inside the inner rim:
            keeps the central letter/number completely clear at every plate size.
          */}
          <line
            x1="3.4"
            y1="20.6"
            x2="6.6"
            y2="17.4"
            stroke="currentColor"
            strokeWidth={mini ? "1.9" : "1.75"}
            strokeLinecap="round"
          />
          <line
            x1="17.4"
            y1="6.6"
            x2="20.6"
            y2="3.4"
            stroke="currentColor"
            strokeWidth={mini ? "1.9" : "1.75"}
            strokeLinecap="round"
          />
        </svg>
      );
    case "passed":
      return (
        <svg
          viewBox="0 0 12 12"
          aria-hidden="true"
          data-mark="hollow-dot"
          className={cornerMarkClass}
        >
          <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="2.1" />
        </svg>
      );
    case "current":
      return (
        <span aria-hidden="true" data-mark="current" className="pointer-events-none sr-only" />
      );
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
  return (
    <div key={plateKey} aria-hidden="true" data-state="empty" style={style} className={classes} />
  );
}
