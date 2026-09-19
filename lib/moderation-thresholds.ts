/**
 * Every number the telemetry triage (the "suspicious questions" list) uses, in
 * ONE place. Nothing else in the code may hard-code these: the list, its
 * explanation on the page and the tests all read them from here.
 */

export type TriageThresholds = {
  /**
   * A question must have been shown at least this many times before its rates
   * mean anything. Pilot volume is low — a question comes up roughly once in
   * every eighty games — so a higher minimum would leave the list empty. A small
   * sample is noisy; the list shows `shown` so the moderator can weigh a 1-in-5
   * row for themselves, and sorts by it so the best-supported rows come first.
   */
  minShown: number;
  /** A correct rate (correct / shown) strictly BELOW this is suspicious. */
  lowCorrectRate: number;
  /**
   * An instant-pass rate (instant_pass / shown) at or ABOVE this is suspicious:
   * players give up at once, so they may not understand the clue.
   *
   * Dormant for now: nothing increments `question_stats.instant_pass` yet, so
   * this criterion cannot fire on real data until a writer is added.
   */
  highInstantPassRate: number;
  /**
   * A rejected answer typed at least this many times is suspicious: either it is
   * a valid answer the question misses, or the clue describes the wrong word.
   *
   * NOT arbitrary: it is the predicate of the partial index
   * `rejected_answers_hot_idx` (`WHERE count >= 5`, db/schema.ts). A different
   * number would keep the query from using that index and leave it orphaned.
   * To change it, change the index predicate in db/schema.ts in the same
   * migration. tests/moderation-thresholds.test.ts keeps the two in step.
   */
  hotRejectedCount: number;
};

export const TRIAGE_THRESHOLDS: Readonly<TriageThresholds> = Object.freeze({
  minShown: 5,
  lowCorrectRate: 0.25,
  highInstantPassRate: 0.3,
  hotRejectedCount: 5,
});
