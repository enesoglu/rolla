import type { ReactNode } from "react";
import Link from "next/link";

import type { Locale } from "../../lib/texts";
import { StaticPlate } from "../play/plate";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { ChevronIcon } from "./icons";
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
};

/**
 * One row of a moderation list: idle enamel letter
 * plate at left, bold clue + subtitle beside it, summary/stats column, and an
 * outlined "İncele" link on the right. On phones the text stacks into one column
 * and the whole row is the link, marked by a chevron. The plate is decoration for
 * sighted readers, so the letter is repeated for screen readers. Hook-free.
 */
export function QuestionRow({
  questionId,
  locale,
  letter,
  clue,
  subtitle,
  meta,
}: QuestionRowProps) {
  return (
    <li
      key={questionId}
      className={`relative grid grid-cols-[auto_minmax(0,1fr)_auto] ${
        // Without a meta column the row is short: its text centres on the plate.
        meta ? "items-start" : "items-center"
      } gap-x-4 gap-y-1 py-4 lg:items-center lg:gap-x-6 lg:py-6 ${
        meta ? "lg:grid-cols-[auto_minmax(0,1fr)_minmax(240px,360px)_auto]" : ""
      }`}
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
      </div>

      {meta ? (
        <div className="col-start-2 row-start-2 flex min-w-0 flex-col gap-0.5 lg:col-start-3 lg:row-start-1">
          {meta}
        </div>
      ) : null}

      <Link
        href={`/moderation/questions/${questionId}`}
        aria-label={`İncele: ${clue}`}
        className={`${TOUCH_TARGET_CLASS} -ml-6 flex items-center justify-end after:absolute after:inset-0 lg:ml-0 lg:after:content-none`}
      >
        <span aria-hidden="true" className={`${SECONDARY_BUTTON_CLASS} h-[52px] min-w-[114px] text-[16px] max-lg:hidden`}>
          İncele
        </span>
        <ChevronIcon direction="right" className="-mr-1 text-quiet lg:hidden" />
      </Link>
    </li>
  );
}
