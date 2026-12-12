import type { CSSProperties, Ref } from "react";

import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import type { RingState } from "../../lib/ring";
import { emptyLoopCells, loopCell, stripOrder, type LoopCell } from "./loop-layout";
import { EmptyPlate, Plate, ringStatusToPlateState } from "./plate";

/** Cevap kutusu ipucunu ekran okuyucuya bununla bağlar (aria-describedby). */
export const CLUE_ID = "ipucu";

type LetterRingProps = {
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** Halkanın ortasında (kısa görünür yükseklikte şeridin altında) gösterilen ipucu. */
  clue?: string | null;
  alphabet?: readonly string[];
  /** Şerit görünümünde kaydırılan öğe; yeni harfte başa alınır. */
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
 * 8 × 7 dikdörtgen emaye harf halkası; ipucu ortadaki 6 × 5 alanda durur.
 * Görünür yükseklik küçüldüğünde (klavye açıkken) yalnızca CSS ile tek satırlık
 * yatay şeride dönüşür ve ipucu şeridin altına iner. Hook içermez.
 */
export function LetterRing({
  ring,
  onSelectLetter,
  clue = null,
  alphabet = ALPHABET,
  trackRef,
}: LetterRingProps) {
  const count = alphabet.length;
  const activeIndex = alphabet.findIndex((letter) => ring[letter] === "active");
  const empties = emptyLoopCells(count);

  return (
    <div className="plate-loop">
      <div className="plate-loop-track" ref={trackRef} role="group" aria-label="Harf halkası">
        {alphabet.map((letter, index) => {
          const cell = loopCell(index, count);
          const order = stripOrder(index, count, activeIndex);
          return Plate({
            plateKey: letter,
            letter,
            state: ringStatusToPlateState(ring[letter]),
            onSelect: onSelectLetter,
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
