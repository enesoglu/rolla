import type { ReactNode } from "react";

import { StaticPlate } from "../play/plate";
import { formatLetter } from "./labels";

/**
 * One row of a moderation list: the question's letter on a plate, its clue in
 * bold, and whatever the list says about it below. Rows are separated by a thin
 * top line instead of being boxed. The plate is decoration for sighted readers,
 * so the letter is repeated for screen readers. Hook-free.
 */
export function QuestionRow({
  questionId,
  letter,
  clue,
  children,
}: {
  questionId: number;
  letter: string;
  clue: string;
  children: ReactNode;
}) {
  return (
    <li
      key={questionId}
      className="flex items-start gap-md border-t border-border py-md"
    >
      <StaticPlate letter={letter} state="idle" />
      <div className="flex min-w-0 flex-1 flex-col gap-xs">
        <span className="sr-only">{formatLetter(letter)} harfi</span>
        <p className="font-display text-xl leading-snug font-bold break-words">
          {clue}
        </p>
        {children}
      </div>
    </li>
  );
}

/** "İncele" / "Soruyu incele" link of a row: bold accent text, 44px target. */
export const ROW_LINK_CLASS =
  "inline-flex min-h-11 min-w-11 items-center self-start font-bold text-accent hover:underline";
