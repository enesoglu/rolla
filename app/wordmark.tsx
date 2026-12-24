import type { CSSProperties } from "react";

import { StaticPlate, type StaticPlateState } from "./play/plate";

const WORDMARK_LETTERS = ["r", "o", "l", "l", "a"] as const;

export type WordmarkVariant = "default" | "idle" | "muted" | "warning";
export type WordmarkSize = "md" | "lg" | "loop";

export type WordmarkProps = {
  /**
   * - `default`: R blue active, O L L A idle (login)
   * - `idle`: all five idle (inside decorative home loop)
   * - `muted`: all five disabled grey (maintenance)
   * - `warning`: R yellow passed, O L L A disabled grey (start error)
   */
  variant?: WordmarkVariant;
  /** `lg` draws 64px header plates (56px on narrow 360px phones); `loop` scales inside the home ring. */
  size?: WordmarkSize;
};

function stateFor(variant: WordmarkVariant, index: number): StaticPlateState {
  switch (variant) {
    case "idle":
      return "idle";
    case "muted":
      return "not-in-game";
    case "warning":
      return index === 0 ? "passed" : "not-in-game";
    case "default":
      return index === 0 ? "current" : "idle";
  }
}

function sizeClasses(size: WordmarkSize): {
  gap: string;
  plate: string;
  style?: CSSProperties;
} {
  switch (size) {
    case "lg":
      return {
        gap: "gap-2",
        plate: "h-14 w-14 text-[26px] min-[390px]:h-16 min-[390px]:w-16 min-[390px]:text-[32px]",
        style: { "--plate-size": "64px" } as CSSProperties,
      };
    case "loop":
      return {
        gap: "gap-1.5 lg:gap-2",
        plate: "h-[calc(var(--loop-cell)*0.94)] w-[calc(var(--loop-cell)*0.94)]",
      };
    case "md":
      return {
        gap: "gap-1.5",
        plate: "h-11 w-11",
      };
  }
}

/**
 * Five enamel plates spelling R O L L A. Read by screen readers as a single
 * "rolla" heading; the plates themselves are hidden. Hook-free.
 */
export function Wordmark({ variant = "default", size = "md" }: WordmarkProps = {}) {
  const { gap, plate, style } = sizeClasses(size);
  return (
    <h1 aria-label="rolla" className={`inline-flex items-center ${gap}`}>
      {WORDMARK_LETTERS.map((letter, index) =>
        StaticPlate({
          plateKey: `wordmark-${index}`,
          letter,
          state: stateFor(variant, index),
          className: plate,
          style,
        }),
      )}
    </h1>
  );
}
