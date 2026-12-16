import type { CSSProperties, Ref } from "react";

import { ALPHABETS } from "../../lib/alphabet";
import type { RingState } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { emptyLoopCells, loopCell, stripOrder, type LoopCell } from "./loop-layout";
import { EmptyPlate, Plate, ringStatusToPlateState } from "./plate";

/** Links the answer input to the clue for screen readers (aria-describedby). */
export const CLUE_ID = "ipucu";

type LetterRingProps = {
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** Clue shown in the center of the loop (below the strip at short viewport heights). */
  clue?: string | null;
  /** Loop locale: determines letters and labels; defaults to Turkish. */
  locale?: Locale;
  /** Defaults to `locale`'s alphabet. */
  alphabet?: readonly string[];
  /** Scrollable element in strip view; reset to start on letter change. */
  trackRef?: Ref<HTMLDivElement>;
};

type LoopSlotStyle = CSSProperties & {
  "--loop-row": number;
  "--loop-col": number;
  "--strip-order": number;
};

function slotStyle(cell: LoopCell, order: number): LoopSlotStyle {
  return {
    "--loop-row": cell.row,
    "--loop-col": cell.col,
    "--strip-order": order,
  };
}

/**
 * 8 × 7 rectangular enamel letter loop; clue sits in the central 6 × 5 area.
 * Collapses via CSS alone into a single-row horizontal strip with the clue
 * underneath when visible height shrinks (keyboard open). Hook-free.
 */
export function LetterRing({
  ring,
  onSelectLetter,
  clue = null,
  locale = DEFAULT_LOCALE,
  alphabet = ALPHABETS[locale],
  trackRef,
}: LetterRingProps) {
  const count = alphabet.length;
  const activeIndex = alphabet.findIndex((letter) => ring[letter] === "active");
  const empties = emptyLoopCells(count);

  return (
    <div className="plate-loop">
      <div className="plate-loop-track" ref={trackRef} role="group" aria-label={TEXTS[locale].game.ringLabel}>
        {alphabet.map((letter, index) => {
          const cell = loopCell(index, count);
          const order = stripOrder(index, count, activeIndex);
          return Plate({
            plateKey: letter,
            letter,
            state: ringStatusToPlateState(ring[letter]),
            onSelect: onSelectLetter,
            locale,
            className: "plate-loop-slot",
            style: slotStyle(cell, order),
          });
        })}
        {empties.map((cell, index) =>
          EmptyPlate({
            plateKey: `empty-${count + index}`,
            className: "plate-loop-slot plate-loop-empty",
            style: slotStyle(cell, count + index),
          }),
        )}
      </div>
      {clue ? (
        <div className="plate-loop-clue">
          <p id={CLUE_ID} className="plate-loop-clue-text">{clue}</p>
        </div>
      ) : null}
    </div>
  );
}
