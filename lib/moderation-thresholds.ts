/**
 * Every number the telemetry triage (the "suspicious questions" list) and the
 * member-review consensus use, in ONE place — together with the consensus
 * RULE itself, which reads those numbers and is shared by the writer
 * (lib/review-queue.ts) and the moderator's early warning
 * (lib/triage-rules.ts), so the two can never drift apart.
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
  /**
   * The suspicious list also shows questions that carry at least this many
   * live `broken` verdicts from members — a signal the report queue cannot
   * give, because a verdict is not a report. "Below the consensus" is
   * automatic: a question that met the consensus is already `quarantined`,
   * and handled statuses are not listed at all.
   */
  brokenVerdicts: number;
};

export const TRIAGE_THRESHOLDS: Readonly<TriageThresholds> = Object.freeze({
  minShown: 5,
  lowCorrectRate: 0.25,
  highInstantPassRate: 0.3,
  hotRejectedCount: 5,
  brokenVerdicts: 2,
});

export type ReviewConsensusThresholds = {
  /**
   * At least this many live `broken` verdicts are needed before the consensus
   * pulls a question out of play. A verdict is live when it was not reverted
   * and its member's contributions were not revoked.
   */
  minBrokenVerdicts: number;
  /**
   * ...and `broken` must be at least this many times `sound`: consensus is not
   * a majority of one, it is a clear verdict. `unsure` never counts on either
   * side.
   */
  brokenOverSound: number;
};

/** The member-review consensus (consensus of member verdicts, not a moderator sign-off). */
export const REVIEW_CONSENSUS: Readonly<ReviewConsensusThresholds> = Object.freeze({
  minBrokenVerdicts: 3,
  brokenOverSound: 2,
});

/**
 * The consensus rule itself: at least `minBrokenVerdicts` live `broken`
 * verdicts, and `broken` at least `brokenOverSound` times `sound`. The
 * writer applies it; the moderators' early warning shows a question only
 * when it is NOT met, so the list never echoes what the consensus already
 * handled. Pure: no database, no clock.
 */
export function isConsensusMet(
  broken: number,
  sound: number,
  consensus: Readonly<ReviewConsensusThresholds> = REVIEW_CONSENSUS,
): boolean {
  return broken >= consensus.minBrokenVerdicts && broken >= consensus.brokenOverSound * sound;
}

export type MemberListThresholds = {
  /**
   * Minimum number of resolved reports before a member's accuracy rate enters
   * the default low-accuracy filter (minimum sample plus accuracy).
   */
  minResolvedReports: number;
  /**
   * An accuracy rate (reports_accurate / reports_resolved) strictly BELOW this
   * puts the member in the default low-accuracy filter.
   */
  lowAccuracyRate: number;
  /** How many members one page of the list shows. */
  pageSize: number;
};

export const MEMBER_LIST_THRESHOLDS: Readonly<MemberListThresholds> = Object.freeze({
  minResolvedReports: 10,
  lowAccuracyRate: 0.4,
  pageSize: 50,
});
