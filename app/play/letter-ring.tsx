import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import type { RingState } from "../../lib/ring";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type LetterRingProps = {
  ring: RingState;
  onSelectLetter: (letter: string) => void;
};

/**
 * Harf halkası. Hook içermiyor (bkz. answer-form.tsx). 26 buton dar ekranda
 * küçülmesin diye her biri dokunma hedefi tabanında ve satırlara sarılıyor.
 */
export function LetterRing({ ring, onSelectLetter }: LetterRingProps) {
  return (
    <div className="flex flex-wrap justify-center gap-xs" role="list" aria-label="Harf halkası">
      {ALPHABET.map((letter) => (
        <button
          key={letter}
          type="button"
          disabled={ring[letter] === undefined}
          onClick={() => onSelectLetter(letter)}
          className={ringButtonClass(ring[letter])}
          aria-current={ring[letter] === "active"}
        >
          {letter.toLocaleUpperCase("tr-TR")}
        </button>
      ))}
    </div>
  );
}

function ringButtonClass(status: RingState[string] | undefined): string {
  const base = `rounded-sm p-sm ${TOUCH_TARGET_CLASS}`;
  switch (status) {
    case "active":
      return `${base} bg-accent text-accent-foreground`;
    case "correct":
      return `${base} bg-success text-accent-foreground`;
    case "wrong":
      return `${base} bg-danger text-accent-foreground`;
    case "passed":
      return `${base} bg-muted text-accent-foreground`;
    case "idle":
      return `${base} bg-surface text-foreground border border-border`;
    default:
      return `${base} bg-surface text-muted opacity-40`;
  }
}
