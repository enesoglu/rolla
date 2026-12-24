import type { SessionSummary } from "../../lib/session";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { StaticPlate } from "./plate";

export type ScoreLineProps = SessionSummary & {
  locale?: Locale;
  /** `inline`: compact horizontal plates (phone); `stack`: vertical rows with labels (desktop). */
  layout?: "inline" | "stack";
};

/**
 * Live score counters rendered as enamel plates.
 * Always exposes full spoken labels (`"6 doğru"`, `"1 yanlış"`, `"2 pas"`) for screen readers.
 * Hook-free.
 */
export function ScoreLine({
  correctCount,
  wrongCount,
  passCount,
  locale = DEFAULT_LOCALE,
  layout = "inline",
}: ScoreLineProps) {
  const t = TEXTS[locale].game;
  const items = [
    {
      key: "correct",
      state: "correct" as const,
      count: correctCount,
      label: t.scoreLabelCorrect,
      spoken: t.scoreCorrect(correctCount),
    },
    {
      key: "wrong",
      state: "wrong" as const,
      count: wrongCount,
      label: t.scoreLabelWrong,
      spoken: t.scoreWrong(wrongCount),
    },
    {
      key: "passed",
      state: "passed" as const,
      count: passCount,
      label: t.scoreLabelPass,
      spoken: t.scorePass(passCount),
    },
  ];

  if (layout === "stack") {
    return (
      <div className="flex flex-col items-end gap-3.5 tabular-nums">
        {items.map((item) => (
          <div key={item.key} className="flex items-center gap-3.5">
            <span aria-hidden="true" className="text-[18px] font-medium text-ink">
              {item.label}
            </span>
            {StaticPlate({
              letter: String(item.count),
              state: item.state,
              mini: true,
              className: "h-11 w-11 text-[17px]",
            })}
            <span className="sr-only">{item.spoken}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 tabular-nums">
      {items.map((item) => (
        <span key={item.key} className="inline-flex items-center">
          {StaticPlate({
            letter: String(item.count),
            state: item.state,
            mini: true,
            className: "h-10 w-10 text-[16px]",
          })}
          <span className="sr-only">{item.spoken}</span>
        </span>
      ))}
    </div>
  );
}
