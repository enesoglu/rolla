import { StaticPlate } from "./play/plate";

const WORDMARK_LETTERS = ["r", "o", "l", "l", "a"] as const;

/**
 * Beş emaye plaka: R (aktif/kobalt) ve O L L A (bekleyen). Ekran okuyucuya tek
 * bir "rolla" başlığı olarak okunur; plakaların kendisi gizlidir. Hook içermez.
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
