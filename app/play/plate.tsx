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
  /** Büyük harf ve ekran okuyucu etiketinin dili; verilmezse Türkçe. */
  locale?: Locale;
  className?: string;
  style?: CSSProperties;
  plateKey?: string;
};

/**
 * Emaye harf plakası. Hook içermez; düz fonksiyon olarak da çağrılabilir.
 *
 * Durum hiçbir zaman yalnızca renkle anlatılmaz:
 * - correct: sağ üstte onay imi (tick)
 * - wrong: harfin arkasında çapraz çizgi (diagonal stroke)
 * - passed: sağ üstte içi boş nokta (hollow dot)
 * - current: çift emaye çerçeve + alt vurgu çizgisi ve aria-current
 * - not-in-game: kesikli çerçeve ve disabled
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
   * Ekran okuyucu için sonuç sözcüğü (ör. "doğru", "yanlış").
   * Verilmediğinde plaka salt dekoratiftir ve ekran okuyucudan gizlenir.
   */
  srOutcome?: string;
  /** Büyük harfin dili; verilmezse Türkçe. */
  locale?: Locale;
  className?: string;
  plateKey?: string;
};

/**
 * Buton olmayan emaye harf plakası (wordmark ve sonuç satırları için): Plate
 * ile aynı durum işaretlerini çizer, farkı tıklanabilir olmamasıdır.
 * Hook içermez; düz fonksiyon olarak çağrılabilir.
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
            // Kırmızı zemin üzerinde ölçülen en az 3:1 (iki temada da: plaka
            // renkleri temaya göre değişmez). %35'te ~2.5:1 kalıyordu, işaret
            // yalnız renkten okunuyordu. Harf (z-10, tam opak) okunur kalır.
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
    // Kesikli çerçeve ve boş plaka kendileri işarettir.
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

/** 26'dan az harfli alfabelerde kenarın son yuvasını tamamlayan boş emaye plaka. */
export function EmptyPlate({ className, style, plateKey }: EmptyPlateProps) {
  const classes = ["plate", "plate--empty", className ?? ""].filter(Boolean).join(" ");
  return <div key={plateKey} aria-hidden="true" data-state="empty" style={style} className={classes} />;
}
