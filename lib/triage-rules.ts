/**
 * The triage rules as pure functions: which criteria a question meets, and how
 * suspicious rows are ordered. The database query (lib/moderation-triage.ts)
 * only narrows the candidates; the boundaries — strictly below, at or above —
 * are decided here and nowhere else.
 */
import { compareByAlphabet } from "./alphabet";
import { isConsensusMet, TRIAGE_THRESHOLDS, type TriageThresholds } from "./moderation-thresholds";

export type TriageReason =
  | "low_correct_rate"
  | "high_instant_pass"
  | "hot_rejected_answer"
  | "broken_verdicts";

export type TriageFacts = {
  shown: number;
  correct: number;
  instantPass: number;
  /** The highest count among the question's rejected answers; null when it has none. */
  topRejectedCount: number | null;
  /** Live `broken` verdicts from members; 0 when there is none. */
  brokenVerdicts: number;
  /** Live `sound` verdicts from members; 0 when there is none. */
  soundVerdicts: number;
};

export function triageReasons(
  facts: TriageFacts,
  thresholds: Readonly<TriageThresholds> = TRIAGE_THRESHOLDS,
): TriageReason[] {
  const reasons: TriageReason[] = [];
  const enoughShown = facts.shown >= thresholds.minShown && facts.shown > 0;

  if (enoughShown && facts.correct / facts.shown < thresholds.lowCorrectRate) {
    reasons.push("low_correct_rate");
  }
  if (enoughShown && facts.instantPass / facts.shown >= thresholds.highInstantPassRate) {
    reasons.push("high_instant_pass");
  }
  if (facts.topRejectedCount !== null && facts.topRejectedCount >= thresholds.hotRejectedCount) {
    reasons.push("hot_rejected_answer");
  }
  // Telemetriye hiç girmemiş bir soru bile listelenir: üyeler "hatalı" dediyse
  // o sinyal telemetriden güçlüdür. Ama yalnız KONSENSÜSÜN ALTINDAKİLER: canlı
  // hükümler konsensüs kuralını çoktan doldurmuşsa (bir yönetici geri getirmiş ya da
  // bir sağlam hüküm geri alınmış olabilir) o soru konsensüsün işidir, listenin
  // değil — kural yazanın (isConsensusMet) kendisi karar verir.
  if (
    facts.brokenVerdicts >= thresholds.brokenVerdicts &&
    !isConsensusMet(facts.brokenVerdicts, facts.soundVerdicts)
  ) {
    reasons.push("broken_verdicts");
  }

  return reasons;
}

/**
 * Most shown first — the rows backed by the most plays are the most reliable —
 * then Turkish alphabet order, then the question id so the order is stable.
 */
export function compareTriageRows(
  a: { shown: number; letter: string; questionId: number },
  b: { shown: number; letter: string; questionId: number },
): number {
  return b.shown - a.shown || compareByAlphabet(a.letter, b.letter) || a.questionId - b.questionId;
}
