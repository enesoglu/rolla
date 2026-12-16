import { StaticPlate } from "./play/plate";

const WORDMARK_LETTERS = ["r", "o", "l", "l", "a"] as const;

/**
 * Five enamel plates: R (current/cobalt) and O L L A (idle). Read by screen
 * readers as a single "rolla" heading; the plates themselves are hidden. Hook-free.
 */
export function Wordmark() {
  return (
    <h1 aria-label="rolla" className="inline-flex items-center gap-1.5">
      {WORDMARK_LETTERS.map((letter, index) =>
        StaticPlate({
          plateKey: `wordmark-${index}`,
          letter,
          state: index === 0 ? "current" : "idle",
        }),
      )}
    </h1>
  );
}
