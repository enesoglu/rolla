import type { ReactNode } from "react";

import type { Locale } from "../../lib/texts";
import { StaticPlate } from "../play/plate";
import { SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { formatLetter } from "./labels";

export type QuestionRowProps = {
  questionId: number;
  /** Pool of the question: decides the capital of its letter. */
  locale: Locale;
  letter: string;
  clue: string;
  /** Optional line directly below the clue (e.g. "Cevap: çatal"). */
  subtitle?: ReactNode;
  /** Summary or triage reasons, placed in the middle column on desktop. */
  meta?: ReactNode;
  /** Row action ("İncele" link), placed on the right edge on desktop. */
  action?: ReactNode;
  /** Optional fallback slot when callers pass children directly. */
  children?: ReactNode;
};

/**
 * One row of a moderation list: idle enamel letter
 * plate at left, bold clue + subtitle beside it, summary/stats column, and
 * outlined "İncele" action on the right. Stacks cleanly into one column on
 * phones. The plate is decoration for sighted readers, so the letter is
 * repeated for screen readers. Hook-free.
 */
export function QuestionRow({
  questionId,
  locale,
  letter,
  clue,
  subtitle,
  meta,
  action,
  children,
}: QuestionRowProps) {
  return (
    <li
      key={questionId}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 py-5 lg:grid-cols-[auto_minmax(0,1fr)_minmax(240px,360px)_auto] lg:items-center lg:gap-x-6 lg:py-6"
    >
      <StaticPlate
        letter={letter}
        locale={locale}
        state="idle"
        className="h-11 w-11 text-[20px] lg:h-[52px] lg:w-[52px] lg:text-[24px]"
      />

      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="sr-only">{formatLetter(letter, locale)} harfi</span>
        <p className="break-words text-[17px] font-bold leading-snug text-ink lg:text-[18px]">
          {clue}
        </p>
        {subtitle}
        {children}
      </div>

      {meta ? (
        <div className="col-start-2 flex min-w-0 flex-col gap-0.5 lg:col-start-auto">
          {meta}
        </div>
      ) : null}

      {action ? (
        <div className="col-start-2 flex items-center lg:col-start-auto lg:justify-end">
          {action}
        </div>
      ) : null}
    </li>
  );
}

/** "İncele" button-style link of a row, 44px+ target. */
export const ROW_LINK_CLASS = `${SECONDARY_BUTTON_CLASS} h-12 min-w-[104px] px-6 text-[15px]`;
