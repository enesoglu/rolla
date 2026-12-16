import type { SessionSummary } from "../../lib/session";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";

/**
 * Live score during gameplay: separate colored words ("6 doğru", "1 yanlış",
 * "2 pas") without a middle dot.
 */
export function ScoreLine({
  correctCount,
  wrongCount,
  passCount,
  locale = DEFAULT_LOCALE,
}: SessionSummary & { locale?: Locale }) {
  const t = TEXTS[locale].game;
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-md gap-y-xs text-sm font-semibold tabular-nums">
      <span className="text-success">{t.scoreCorrect(correctCount)}</span>{" "}
      <span className="text-danger">{t.scoreWrong(wrongCount)}</span>{" "}
      <span className="text-warning">{t.scorePass(passCount)}</span>
    </p>
  );
}
