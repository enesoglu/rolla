/**
 * Previewing and revoking all contributions of one member.
 *
 * Preview and execution run the exact same decision function (`planRevocation`)
 * so the numbers shown in the confirmation panel are always computed by the
 * same rules that the transaction writes. The POST carries the five counts the
 * admin saw; inside the transaction, after locking, they are compared with a
 * fresh plan and nothing is written when they differ.
 *
 * Lock order in `revokeContributions` follows the single table lock order shared
 * across moderation and review transactions (`questions` rows ascending id ->
 * `question_reports` rows ascending id -> `users` rows):
 *   1. Every affected `questions` row in ascending `id` order (`FOR NO KEY UPDATE`)
 *   2. The member's live `question_reports` rows ON THOSE QUESTIONS in ascending
 *      `id` order (`FOR UPDATE`). A report on a question we have not locked is
 *      never locked here: a pull that holds that question and its sibling
 *      reports would wait for our `users` row while we wait for its reports.
 *   3. The target member's `users` row (`FOR UPDATE`). Report and review inserts
 *      take this row `FOR KEY SHARE` (recordReview: `FOR SHARE`) and recheck the revocation, so from here on the
 *      member's contributions cannot grow.
 *   4. The affected question set is read again. When it grew (a report or review
 *      on a new question committed before step 3) the transaction rolls back
 *      without writing and starts again with the union locked in ascending
 *      order, at most `MAX_LOCK_ROUNDS` times, then fails with an error.
 *   5. All writes; reports and reviews are reverted with set-based updates by
 *      `user_id`, so a row that committed after the ids were first read is
 *      caught too.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  answerOrigin,
  questionReports,
  questionRevisions,
  questionReviews,
  questionStatus,
  questions,
  users,
} from "../db/schema";
import { compareByAlphabet } from "./alphabet";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";
import { memberDisplayName } from "./members";
import {
  isConsensusMet,
  REVIEW_CONSENSUS,
  type ReviewConsensusThresholds,
} from "./moderation-thresholds";
import type {
  AnswerOrigin,
  QuestionStatus,
  ReportStatus,
  ReportType,
  RevisionType,
} from "./moderation-types";
import { PULL_VINDICATES } from "./report-credit";
import { writeConsensusQuarantine, type Verdict } from "./review-queue";
import type { Locale } from "./texts";

/** How many times the lock set may grow before a revocation gives up. */
export const MAX_LOCK_ROUNDS = 5;

const LIVE_REPORT_STATUSES: ReportStatus[] = ["pending", "applied"];
const QUESTION_STATUS_VALUES: readonly QuestionStatus[] = questionStatus.enumValues;
const ANSWER_ORIGIN_VALUES: readonly AnswerOrigin[] = answerOrigin.enumValues;

export type ManualLookQuestion = {
  questionId: number;
  locale: Locale;
  letter: string;
  clue: string;
};

/** The five numbers the confirmation shows; the POST must carry them back. */
export type RevokeCounts = {
  reportsCount: number;
  reviewsCount: number;
  changesUndone: number;
  changesManual: number;
  /**
   * Active questions the revocation itself pulls out of play: removing the
   * member's `sound` verdict can leave the remaining live verdicts meeting the
   * consensus (lib/moderation-thresholds.ts). Those get the same quarantine
   * write a verdict submission would make (lib/review-queue.ts).
   */
  changesQuarantined: number;
};

export type RevokePreviewResult =
  | {
      status: "ok";
      memberId: string;
      displayName: string;
      alreadyRevoked: boolean;
      reportsCount: number;
      reviewsCount: number;
      changesUndone: number;
      changesManual: number;
      changesQuarantined: number;
      manualQuestions: ManualLookQuestion[];
    }
  | { status: "not_found" }
  | { status: "target_is_admin" };

export type RevokeContributionsResult =
  | {
      status: "revoked";
      reportsReverted: number;
      reviewsReverted: number;
      changesUndone: number;
      changesManual: number;
      changesQuarantined: number;
      manualQuestions: ManualLookQuestion[];
    }
  | {
      status: "already_revoked";
      reportsReverted: 0;
      reviewsReverted: 0;
      changesUndone: 0;
      /** Derived from the database, so a repeat shows the same list as the first answer. */
      changesManual: number;
      changesQuarantined: 0;
      manualQuestions: ManualLookQuestion[];
    }
  | ({ status: "plan_changed" } & RevokeCounts & { manualQuestions: ManualLookQuestion[] })
  | { status: "not_found" }
  | { status: "target_is_admin" };

type QuestionSnapshot = {
  id: number;
  locale: Locale;
  letter: string;
  clue: string;
  status: QuestionStatus;
  difficulty: number;
};

type AnswerSnapshot = {
  id: number;
  questionId: number;
  answerText: string;
  normalizedAnswer: string;
  isCanonical: boolean;
  origin: AnswerOrigin;
  revisionId: number | null;
};

type SourceReport = {
  id: number;
  userId: string;
  type: ReportType;
  status: ReportStatus;
  /** When the report's author was revoked; a report only becomes `reverted` that way. */
  ownerRevokedAt: Date | null;
};

type LiveRevisionRow = {
  id: number;
  questionId: number;
  type: RevisionType;
  before: unknown;
  after: unknown;
  sourceReportIds: number[];
  appliedByUserId: string | null;
};

type PlannedWrite =
  | { kind: "set_status"; questionId: number; status: QuestionStatus }
  | { kind: "set_clue"; questionId: number; clue: string }
  | { kind: "set_difficulty"; questionId: number; difficulty: number }
  | { kind: "remove_answer"; answerId: number }
  | {
      kind: "restore_answer";
      questionId: number;
      answerText: string;
      normalizedAnswer: string;
      isCanonical: boolean;
      origin: AnswerOrigin;
    }
  | {
      kind: "quarantine";
      questionId: number;
      beforeStatus: QuestionStatus;
      broken: number;
      sound: number;
    };

type RevocationPlan = {
  liveReportIds: number[];
  liveReviewIds: number[];
  writes: PlannedWrite[];
  revertedRevisionIds: number[];
  changesUndone: number;
  changesManual: number;
  changesQuarantined: number;
  manualQuestions: ManualLookQuestion[];
};

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function isQuestionStatus(value: unknown): value is QuestionStatus {
  return typeof value === "string" && QUESTION_STATUS_VALUES.includes(value as QuestionStatus);
}

function isAnswerOrigin(value: unknown): value is AnswerOrigin {
  return typeof value === "string" && ANSWER_ORIGIN_VALUES.includes(value as AnswerOrigin);
}

function isValidDifficulty(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3;
}

/**
 * Every question id touched by any report or review of `memberId`, sorted in
 * ascending id order for deadlock-free row locking.
 */
async function findAffectedQuestionIds(
  executor: DbExecutor,
  memberId: string,
): Promise<number[]> {
  const reportRows = await executor
    .select({ questionId: questionReports.questionId })
    .from(questionReports)
    .where(eq(questionReports.userId, memberId))
    .groupBy(questionReports.questionId);
  const reviewRows = await executor
    .select({ questionId: questionReviews.questionId })
    .from(questionReviews)
    .where(eq(questionReviews.userId, memberId))
    .groupBy(questionReviews.questionId);

  const ids = new Set<number>();
  for (const row of reportRows) ids.add(row.questionId);
  for (const row of reviewRows) ids.add(row.questionId);
  return [...ids].sort((a, b) => a - b);
}

/**
 * Whether a recorded source report supports the revision, by the rule of the
 * action that wrote it. A pull (`status_changed` with source reports) is
 * supported only by the report types `PULL_VINDICATES` lists: a sibling report
 * that merely got closed along with it (`alt_answer_valid`) is recorded as a
 * source but does not substantiate the pull. Every other action with source
 * reports (an accepted answer) rests on the report it was started from.
 */
function supportsRevision(rev: LiveRevisionRow, reportType: ReportType): boolean {
  return rev.type === "status_changed" ? PULL_VINDICATES[reportType] : true;
}

/**
 * True when the member's reports are the revision's only support: at least one
 * of the member's supporting reports counts (`isMemberReportCounted`), and no
 * other member's supporting report is still standing. A reverted report no
 * longer supports anything.
 */
function restsOnlyOnMember(
  rev: LiveRevisionRow,
  sourceReports: ReadonlyMap<number, SourceReport>,
  memberId: string,
  isMemberReportCounted: (status: ReportStatus) => boolean,
  /**
   * Judge the other members' reports as they stood when `memberId` was revoked:
   * one reverted by a LATER revocation still supported the revision then.
   * Left out, the current state counts (a revocation in progress).
   */
  asOf: Date | null = null,
): boolean {
  let memberSupports = false;
  for (const reportId of rev.sourceReportIds) {
    const source = sourceReports.get(reportId);
    if (!source || !supportsRevision(rev, source.type)) continue;
    if (source.userId === memberId) {
      if (isMemberReportCounted(source.status)) memberSupports = true;
    } else if (source.status !== "reverted") {
      return false;
    } else if (
      asOf !== null &&
      (source.ownerRevokedAt === null || source.ownerRevokedAt.getTime() > asOf.getTime())
    ) {
      // Reverted only after this member's revocation: it still stood then.
      return false;
    }
  }
  return memberSupports;
}

function recordedNormalized(value: unknown): string {
  const norm = field(value, "normalizedAnswer");
  if (typeof norm === "string") return norm;
  const text = field(value, "answerText");
  return typeof text === "string" ? normalizeAnswer(text) : "";
}

function toManualQuestions(
  ids: ReadonlySet<number>,
  snapshots: ReadonlyMap<number, QuestionSnapshot>,
): ManualLookQuestion[] {
  return [...ids]
    .map((id) => snapshots.get(id))
    .filter((q): q is QuestionSnapshot => q !== undefined)
    .map((q) => ({ questionId: q.id, locale: q.locale, letter: q.letter, clue: q.clue }))
    .sort((a, b) => compareByAlphabet(a.letter, b.letter) || a.questionId - b.questionId);
}

function planRevocation(input: {
  questionsById: ReadonlyMap<number, QuestionSnapshot>;
  answersByQuestion: ReadonlyMap<number, AnswerSnapshot[]>;
  liveRevisions: readonly LiveRevisionRow[];
  memberId: string;
  memberLiveReportIds: ReadonlySet<number>;
  memberLiveReviewIds: readonly number[];
  brokenReviewQuestionIds: ReadonlySet<number>;
  /** Questions where the member's live verdict is `sound`: removing it can push the question INTO quarantine. */
  soundReviewQuestionIds: ReadonlySet<number>;
  sourceReports: ReadonlyMap<number, SourceReport>;
  remainingVerdictsByQuestion: ReadonlyMap<number, { broken: number; sound: number }>;
  consensus: Readonly<ReviewConsensusThresholds>;
}): RevocationPlan {
  const {
    questionsById,
    answersByQuestion,
    liveRevisions,
    memberId,
    memberLiveReportIds,
    memberLiveReviewIds,
    brokenReviewQuestionIds,
    soundReviewQuestionIds,
    sourceReports,
    remainingVerdictsByQuestion,
    consensus,
  } = input;

  const revisionsByQuestion = new Map<number, LiveRevisionRow[]>();
  for (const rev of liveRevisions) {
    const list = revisionsByQuestion.get(rev.questionId) ?? [];
    list.push(rev);
    revisionsByQuestion.set(rev.questionId, list);
  }
  for (const list of revisionsByQuestion.values()) {
    list.sort((a, b) => b.id - a.id);
  }

  const isSoleMemberReportRevision = (rev: LiveRevisionRow): boolean =>
    restsOnlyOnMember(rev, sourceReports, memberId, (status) =>
      LIVE_REPORT_STATUSES.includes(status),
    );

  const isUndoneConsensusQuarantine = (rev: LiveRevisionRow): boolean => {
    if (rev.type !== "status_changed") return false;
    if (rev.appliedByUserId !== null || rev.sourceReportIds.length !== 0) return false;
    if (field(rev.after, "status") !== "quarantined") return false;
    if (!brokenReviewQuestionIds.has(rev.questionId)) return false;

    const remaining = remainingVerdictsByQuestion.get(rev.questionId) ?? { broken: 0, sound: 0 };
    return !isConsensusMet(remaining.broken, remaining.sound, consensus);
  };

  const writes: PlannedWrite[] = [];
  const revertedRevisionIds: number[] = [];
  const manualQuestionIds = new Set<number>();
  let changesUndone = 0;
  let changesManual = 0;
  let changesQuarantined = 0;

  const sortedQuestionIds = [...new Set([...revisionsByQuestion.keys(), ...soundReviewQuestionIds])]
    .sort((a, b) => a - b);

  for (const questionId of sortedQuestionIds) {
    const question = questionsById.get(questionId);
    if (!question) continue;

    const working = {
      status: question.status,
      clue: question.clue,
      difficulty: question.difficulty,
      answers: [...(answersByQuestion.get(questionId) ?? [])],
    };

    let newerKeptStatus = false;
    let newerKeptClue = false;
    let newerKeptDifficulty = false;

    const revisions = revisionsByQuestion.get(questionId) ?? [];
    const undoable = (rev: LiveRevisionRow) =>
      isSoleMemberReportRevision(rev) || isUndoneConsensusQuarantine(rev);

    // An addition and a later removal of the same answer that are both being
    // undone cancel out in the database already; undoing either one would
    // restore a copy under a new id or delete the wrong row. Leave the answers
    // and ask for a manual look.
    const answerPairIds = new Set<number>();
    for (const removal of revisions) {
      if (removal.type !== "answer_removed" || !undoable(removal)) continue;
      const removed = recordedNormalized(removal.before);
      if (removed === "") continue;
      for (const addition of revisions) {
        if (
          addition.type === "answer_added" &&
          addition.id < removal.id &&
          undoable(addition) &&
          recordedNormalized(addition.after) === removed
        ) {
          answerPairIds.add(removal.id);
          answerPairIds.add(addition.id);
        }
      }
    }

    for (const rev of revisions) {
      const shouldUndo = undoable(rev);

      if (!shouldUndo) {
        if (rev.type === "status_changed") newerKeptStatus = true;
        if (rev.type === "clue_edited") newerKeptClue = true;
        if (rev.type === "difficulty_changed") newerKeptDifficulty = true;
        continue;
      }

      if (answerPairIds.has(rev.id)) {
        changesManual += 1;
        manualQuestionIds.add(questionId);
        continue;
      }

      if (rev.type === "status_changed") {
        const beforeStatus = field(rev.before, "status");
        const afterStatus = field(rev.after, "status");
        if (
          isQuestionStatus(beforeStatus) &&
          isQuestionStatus(afterStatus) &&
          !newerKeptStatus &&
          working.status === afterStatus
        ) {
          working.status = beforeStatus;
          writes.push({
            kind: "set_status",
            questionId,
            status: beforeStatus,
          });
          revertedRevisionIds.push(rev.id);
          changesUndone += 1;
        } else {
          newerKeptStatus = true;
          changesManual += 1;
          manualQuestionIds.add(questionId);
        }
        continue;
      }

      if (rev.type === "clue_edited") {
        const beforeClue = field(rev.before, "clue");
        const afterClue = field(rev.after, "clue");
        if (
          typeof beforeClue === "string" &&
          typeof afterClue === "string" &&
          !newerKeptClue &&
          working.clue === afterClue
        ) {
          working.clue = beforeClue;
          writes.push({
            kind: "set_clue",
            questionId,
            clue: beforeClue,
          });
          revertedRevisionIds.push(rev.id);
          changesUndone += 1;
        } else {
          newerKeptClue = true;
          changesManual += 1;
          manualQuestionIds.add(questionId);
        }
        continue;
      }

      if (rev.type === "difficulty_changed") {
        const beforeDifficulty = field(rev.before, "difficulty");
        const afterDifficulty = field(rev.after, "difficulty");
        if (
          isValidDifficulty(beforeDifficulty) &&
          isValidDifficulty(afterDifficulty) &&
          !newerKeptDifficulty &&
          working.difficulty === afterDifficulty
        ) {
          working.difficulty = beforeDifficulty;
          writes.push({
            kind: "set_difficulty",
            questionId,
            difficulty: beforeDifficulty,
          });
          revertedRevisionIds.push(rev.id);
          changesUndone += 1;
        } else {
          newerKeptDifficulty = true;
          changesManual += 1;
          manualQuestionIds.add(questionId);
        }
        continue;
      }

      if (rev.type === "answer_added") {
        // Only the exact row this revision recorded, still carrying the fields
        // it recorded. A later answer with the same spelling is another row.
        const recordedId = field(rev.after, "answerId");
        const recordedText = field(rev.after, "answerText");
        const recordedNorm = field(rev.after, "normalizedAnswer");
        const recordedOrigin = field(rev.after, "origin");

        const matchIndex =
          typeof recordedId === "number"
            ? working.answers.findIndex((ans) => ans.id === recordedId)
            : -1;
        const match = matchIndex >= 0 ? working.answers[matchIndex] : undefined;
        const unchanged =
          match !== undefined &&
          !match.isCanonical &&
          typeof recordedText === "string" &&
          match.answerText === recordedText &&
          (typeof recordedNorm !== "string" || match.normalizedAnswer === recordedNorm) &&
          (!isAnswerOrigin(recordedOrigin) || match.origin === recordedOrigin);

        if (match && unchanged) {
          working.answers.splice(matchIndex, 1);
          writes.push({
            kind: "remove_answer",
            answerId: match.id,
          });
          revertedRevisionIds.push(rev.id);
          changesUndone += 1;
        } else {
          changesManual += 1;
          manualQuestionIds.add(questionId);
        }
        continue;
      }

      if (rev.type === "answer_removed") {
        const beforeText = field(rev.before, "answerText");
        const beforeNormRaw = field(rev.before, "normalizedAnswer");
        const beforeCanonical = field(rev.before, "isCanonical") === true;
        const beforeOrigin = field(rev.before, "origin");
        const normalized =
          typeof beforeNormRaw === "string"
            ? beforeNormRaw
            : typeof beforeText === "string"
              ? normalizeAnswer(beforeText)
              : "";

        const alreadyPresent =
          normalized !== "" && working.answers.some((ans) => ans.normalizedAnswer === normalized);
        const canonicalConflict =
          beforeCanonical && working.answers.some((ans) => ans.isCanonical);

        if (
          typeof beforeText === "string" &&
          normalized !== "" &&
          !alreadyPresent &&
          !canonicalConflict
        ) {
          const origin: AnswerOrigin = isAnswerOrigin(beforeOrigin) ? beforeOrigin : "seed";
          working.answers.push({
            id: -rev.id,
            questionId,
            answerText: beforeText,
            normalizedAnswer: normalized,
            isCanonical: beforeCanonical,
            origin,
            revisionId: null,
          });
          writes.push({
            kind: "restore_answer",
            questionId,
            answerText: beforeText,
            normalizedAnswer: normalized,
            isCanonical: beforeCanonical,
            origin,
          });
          revertedRevisionIds.push(rev.id);
          changesUndone += 1;
        } else {
          changesManual += 1;
          manualQuestionIds.add(questionId);
        }
      }
    }
    // Removing the member's `sound` verdict can push the remaining live
    // verdicts across the consensus threshold. The question then gets the same
    // quarantine write a verdict submission would make (lib/review-queue.ts),
    // on the status the undos above left behind — so a question a revocation
    // returns to the pool is judged like any other, not left active while it
    // already meets the rule (and out of the triage signal, which assumes a
    // question that met the consensus was pulled).
    if (soundReviewQuestionIds.has(questionId) && working.status === "active") {
      const remaining = remainingVerdictsByQuestion.get(questionId) ?? { broken: 0, sound: 0 };
      if (isConsensusMet(remaining.broken, remaining.sound, consensus)) {
        writes.push({
          kind: "quarantine",
          questionId,
          beforeStatus: working.status,
          broken: remaining.broken,
          sound: remaining.sound,
        });
        changesQuarantined += 1;
      }
    }
  }

  const manualQuestions = toManualQuestions(manualQuestionIds, questionsById);

  return {
    liveReportIds: [...memberLiveReportIds].sort((a, b) => a - b),
    liveReviewIds: [...memberLiveReviewIds].sort((a, b) => a - b),
    writes,
    revertedRevisionIds,
    changesUndone,
    changesManual,
    changesQuarantined,
    manualQuestions,
  };
}

async function loadSourceReports(
  executor: DbExecutor,
  revisions: readonly LiveRevisionRow[],
): Promise<Map<number, SourceReport>> {
  const ids = new Set<number>();
  for (const rev of revisions) for (const id of rev.sourceReportIds) ids.add(id);
  const result = new Map<number, SourceReport>();
  if (ids.size === 0) return result;
  const rows = await executor
    .select({
      id: questionReports.id,
      userId: questionReports.userId,
      type: questionReports.type,
      status: questionReports.status,
      ownerRevokedAt: users.contributionsRevokedAt,
    })
    .from(questionReports)
    .innerJoin(users, eq(users.id, questionReports.userId))
    .where(inArray(questionReports.id, [...ids]));
  for (const row of rows) result.set(row.id, row);
  return result;
}

/** Live verdicts of every other member whose contributions still count. */
async function tallyRemainingVerdicts(
  executor: DbExecutor,
  questionIds: readonly number[],
  memberId: string,
): Promise<Map<number, { broken: number; sound: number }>> {
  const tallies = new Map<number, { broken: number; sound: number }>();
  if (questionIds.length === 0) return tallies;
  const verdictRows = await executor
    .select({
      questionId: questionReviews.questionId,
      verdict: questionReviews.verdict,
      count: sql<number>`count(*)::int`,
    })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(
      and(
        inArray(questionReviews.questionId, [...questionIds]),
        ne(questionReviews.userId, memberId),
        inArray(questionReviews.verdict, ["broken", "sound"] as Verdict[]),
        isNull(questionReviews.revertedAt),
        isNull(users.contributionsRevokedAt),
      ),
    )
    .groupBy(questionReviews.questionId, questionReviews.verdict);
  for (const row of verdictRows) {
    const tally = tallies.get(row.questionId) ?? { broken: 0, sound: 0 };
    if (row.verdict === "broken") tally.broken = row.count;
    if (row.verdict === "sound") tally.sound = row.count;
    tallies.set(row.questionId, tally);
  }
  return tallies;
}

async function buildPlan(
  executor: DbExecutor,
  memberId: string,
  questionsById: ReadonlyMap<number, QuestionSnapshot>,
  consensus: Readonly<ReviewConsensusThresholds>,
): Promise<RevocationPlan> {
  const memberReports = await executor
    .select({
      id: questionReports.id,
      questionId: questionReports.questionId,
      status: questionReports.status,
    })
    .from(questionReports)
    .where(eq(questionReports.userId, memberId));
  const memberLiveReviews = await executor
    .select({
      id: questionReviews.id,
      questionId: questionReviews.questionId,
      verdict: questionReviews.verdict,
    })
    .from(questionReviews)
    .where(and(eq(questionReviews.userId, memberId), isNull(questionReviews.revertedAt)));

  const memberLiveReportIds = new Set(
    memberReports
      .filter((r) => LIVE_REPORT_STATUSES.includes(r.status))
      .map((r) => r.id),
  );
  const memberLiveReviewIds = memberLiveReviews.map((r) => r.id);
  const brokenReviewQuestionIds = new Set(
    memberLiveReviews.filter((r) => r.verdict === "broken").map((r) => r.questionId),
  );
  const soundReviewQuestionIds = new Set(
    memberLiveReviews.filter((r) => r.verdict === "sound").map((r) => r.questionId),
  );

  const affectedQuestionIds = [...questionsById.keys()];
  if (affectedQuestionIds.length === 0) {
    return {
      liveReportIds: [...memberLiveReportIds].sort((a, b) => a - b),
      liveReviewIds: [...memberLiveReviewIds].sort((a, b) => a - b),
      writes: [],
      revertedRevisionIds: [],
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    };
  }

  const liveRevisions = await executor
    .select({
      id: questionRevisions.id,
      questionId: questionRevisions.questionId,
      type: questionRevisions.type,
      before: questionRevisions.before,
      after: questionRevisions.after,
      sourceReportIds: questionRevisions.sourceReportIds,
      appliedByUserId: questionRevisions.appliedByUserId,
    })
    .from(questionRevisions)
    .where(
      and(
        inArray(questionRevisions.questionId, affectedQuestionIds),
        isNull(questionRevisions.revertedAt),
      ),
    )
    .orderBy(desc(questionRevisions.id));

  const sourceReports = await loadSourceReports(executor, liveRevisions);
  const answerQuestionIdSet = new Set<number>();
  for (const rev of liveRevisions) {
    if (rev.type === "answer_added" || rev.type === "answer_removed") {
      answerQuestionIdSet.add(rev.questionId);
    }
  }

  const answersByQuestion = new Map<number, AnswerSnapshot[]>();
  if (answerQuestionIdSet.size > 0) {
    const answerRows = await executor
      .select({
        id: acceptedAnswers.id,
        questionId: acceptedAnswers.questionId,
        answerText: acceptedAnswers.answerText,
        normalizedAnswer: acceptedAnswers.normalizedAnswer,
        isCanonical: acceptedAnswers.isCanonical,
        origin: acceptedAnswers.origin,
        revisionId: acceptedAnswers.revisionId,
      })
      .from(acceptedAnswers)
      .where(inArray(acceptedAnswers.questionId, [...answerQuestionIdSet]))
      .orderBy(asc(acceptedAnswers.id));

    for (const row of answerRows) {
      const list = answersByQuestion.get(row.questionId) ?? [];
      list.push(row);
      answersByQuestion.set(row.questionId, list);
    }
  }

  const remainingVerdictsByQuestion = await tallyRemainingVerdicts(
    executor,
    [...new Set([...brokenReviewQuestionIds, ...soundReviewQuestionIds])],
    memberId,
  );

  return planRevocation({
    questionsById,
    answersByQuestion,
    liveRevisions,
    memberId,
    memberLiveReportIds,
    memberLiveReviewIds,
    brokenReviewQuestionIds,
    soundReviewQuestionIds,
    sourceReports,
    remainingVerdictsByQuestion,
    consensus,
  });
}

async function loadQuestionSnapshots(
  executor: DbExecutor,
  questionIds: readonly number[],
): Promise<Map<number, QuestionSnapshot>> {
  const byId = new Map<number, QuestionSnapshot>();
  if (questionIds.length === 0) return byId;
  const rows = await executor
    .select({
      id: questions.id,
      locale: questions.locale,
      letter: questions.letter,
      clue: questions.clue,
      status: questions.status,
      difficulty: questions.difficulty,
    })
    .from(questions)
    .where(inArray(questions.id, [...questionIds]));
  for (const row of rows) byId.set(row.id, row);
  return byId;
}

/**
 * The questions a revoked member's contributions left for a manual look, read
 * from the tables alone so the list survives navigation, a lost response and
 * a repeated request.
 *
 * A revision still standing (`reverted_at` empty) is one the revocation meant
 * to undo but could not when the member's reports were, when the member was
 * revoked, all that supported it (same rule as the planner, applied to
 * reverted reports; another member revoked LATER does not change the list), or when
 * it is a consensus quarantine whose remaining verdicts no longer reach the
 * threshold. A revision that another member's report still supports is not
 * listed: it stays on purpose.
 */
export async function listManualLookQuestions(
  executor: DbExecutor,
  memberId: string,
  consensus: Readonly<ReviewConsensusThresholds> = REVIEW_CONSENSUS,
): Promise<{ changesManual: number; manualQuestions: ManualLookQuestion[] }> {
  const [memberRow] = await executor
    .select({ revokedAt: users.contributionsRevokedAt })
    .from(users)
    .where(eq(users.id, memberId));
  const revokedAt = memberRow?.revokedAt ?? null;
  const revertedReports = await executor
    .select({ questionId: questionReports.questionId })
    .from(questionReports)
    .where(and(eq(questionReports.userId, memberId), eq(questionReports.status, "reverted")));
  const revertedBrokenReviews = await executor
    .select({ questionId: questionReviews.questionId })
    .from(questionReviews)
    .where(
      and(
        eq(questionReviews.userId, memberId),
        eq(questionReviews.verdict, "broken"),
        sql`${questionReviews.revertedAt} is not null`,
      ),
    );

  const brokenQuestionIds = new Set(revertedBrokenReviews.map((r) => r.questionId));
  const candidateIds = new Set([...revertedReports.map((r) => r.questionId), ...brokenQuestionIds]);
  if (candidateIds.size === 0) return { changesManual: 0, manualQuestions: [] };

  const liveRevisions = await executor
    .select({
      id: questionRevisions.id,
      questionId: questionRevisions.questionId,
      type: questionRevisions.type,
      before: questionRevisions.before,
      after: questionRevisions.after,
      sourceReportIds: questionRevisions.sourceReportIds,
      appliedByUserId: questionRevisions.appliedByUserId,
    })
    .from(questionRevisions)
    .where(
      and(
        inArray(questionRevisions.questionId, [...candidateIds]),
        isNull(questionRevisions.revertedAt),
      ),
    );

  const sourceReports = await loadSourceReports(executor, liveRevisions);
  const remaining = await tallyRemainingVerdicts(executor, [...brokenQuestionIds], memberId);

  const manualIds = new Set<number>();
  let changesManual = 0;
  for (const rev of liveRevisions) {
    const restsOnMember = restsOnlyOnMember(
      rev,
      sourceReports,
      memberId,
      (status) => status === "reverted",
      revokedAt,
    );
    let quarantineLeft = false;
    if (
      rev.type === "status_changed" &&
      rev.appliedByUserId === null &&
      rev.sourceReportIds.length === 0 &&
      field(rev.after, "status") === "quarantined" &&
      brokenQuestionIds.has(rev.questionId)
    ) {
      const tally = remaining.get(rev.questionId) ?? { broken: 0, sound: 0 };
      quarantineLeft = !isConsensusMet(tally.broken, tally.sound, consensus);
    }
    if (restsOnMember || quarantineLeft) {
      changesManual += 1;
      manualIds.add(rev.questionId);
    }
  }

  const snapshots = await loadQuestionSnapshots(executor, [...manualIds]);
  return { changesManual, manualQuestions: toManualQuestions(manualIds, snapshots) };
}

/**
 * Counts what revoking `memberId`'s contributions would change right now,
 * without locking or writing anything. For a member already revoked the counts
 * are zero and the manual list is read back from the database.
 */
export async function previewRevokeContributions(input: {
  memberId: string;
  adminId: string;
  consensus?: Readonly<ReviewConsensusThresholds>;
}): Promise<RevokePreviewResult> {
  const { memberId, adminId } = input;
  const consensus = input.consensus ?? REVIEW_CONSENSUS;

  const [member] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      contributionsRevokedAt: users.contributionsRevokedAt,
    })
    .from(users)
    .where(eq(users.id, memberId))
    .limit(1);

  if (!member) return { status: "not_found" };
  if (member.id === adminId || member.role === "admin") {
    return { status: "target_is_admin" };
  }

  const displayName = memberDisplayName(member);
  if (member.contributionsRevokedAt !== null) {
    const manual = await listManualLookQuestions(db, memberId, consensus);
    return {
      status: "ok",
      memberId: member.id,
      displayName,
      alreadyRevoked: true,
      reportsCount: 0,
      reviewsCount: 0,
      changesUndone: 0,
      changesManual: manual.changesManual,
      changesQuarantined: 0,
      manualQuestions: manual.manualQuestions,
    };
  }

  const questionIds = await findAffectedQuestionIds(db, memberId);
  const questionsById = await loadQuestionSnapshots(db, questionIds);
  const plan = await buildPlan(db, memberId, questionsById, consensus);

  return {
    status: "ok",
    memberId: member.id,
    displayName,
    alreadyRevoked: false,
    reportsCount: plan.liveReportIds.length,
    reviewsCount: plan.liveReviewIds.length,
    changesUndone: plan.changesUndone,
    changesManual: plan.changesManual,
    changesQuarantined: plan.changesQuarantined,
    manualQuestions: plan.manualQuestions,
  };
}

/** The affected question set grew while locking: start again with this union. */
class LockSetGrew extends Error {
  constructor(readonly questionIds: number[]) {
    super("the member's affected questions changed while locking");
  }
}

/** Test seam: runs after the affected questions were read and before anything is locked. */
export type RevokeTestHooks = {
  afterDiscovery?: (round: number) => Promise<void>;
};

/**
 * Revokes all live contributions of `memberId` in one transaction.
 *
 * Lock order and the retry rule are described at the top of this file.
 * `expected` is what the admin saw when confirming; when a fresh plan, made
 * after locking, differs, nothing is written and `plan_changed` comes back with
 * the new counts.
 */
export async function revokeContributions(input: {
  memberId: string;
  adminId: string;
  expected?: RevokeCounts;
  consensus?: Readonly<ReviewConsensusThresholds>;
  testHooks?: RevokeTestHooks;
}): Promise<RevokeContributionsResult> {
  const { memberId, adminId, expected, testHooks } = input;
  const consensus = input.consensus ?? REVIEW_CONSENSUS;

  let known: number[] = [];
  for (let round = 1; round <= MAX_LOCK_ROUNDS; round++) {
    const discovered = await findAffectedQuestionIds(db, memberId);
    const questionIds = [...new Set([...known, ...discovered])].sort((a, b) => a - b);
    await testHooks?.afterDiscovery?.(round);

    try {
      return await db.transaction(async (tx) =>
        revokeLocked(tx, { memberId, adminId, expected, consensus, questionIds }),
      );
    } catch (error) {
      if (!(error instanceof LockSetGrew)) throw error;
      known = error.questionIds;
    }
  }

  throw new Error(
    `Could not lock the questions of member ${memberId} for revocation after ${MAX_LOCK_ROUNDS} rounds; nothing was changed`,
  );
}

async function revokeLocked(
  tx: DbExecutor,
  input: {
    memberId: string;
    adminId: string;
    expected: RevokeCounts | undefined;
    consensus: Readonly<ReviewConsensusThresholds>;
    questionIds: number[];
  },
): Promise<RevokeContributionsResult> {
  const { memberId, adminId, expected, consensus, questionIds } = input;

  const lockedReportIds = new Set<number>();
  // 1. Affected question rows, ascending id.
  const questionsById = new Map<number, QuestionSnapshot>();
  if (questionIds.length > 0) {
    const lockedQuestions = await tx
      .select({
        id: questions.id,
        locale: questions.locale,
        letter: questions.letter,
        clue: questions.clue,
        status: questions.status,
        difficulty: questions.difficulty,
      })
      .from(questions)
      .where(inArray(questions.id, questionIds))
      .orderBy(asc(questions.id))
      .for("no key update");
    for (const row of lockedQuestions) questionsById.set(row.id, row);

    // 2. The member's live reports on questions that are locked now, ascending id.
    const lockedReports = await tx
      .select({ id: questionReports.id })
      .from(questionReports)
      .where(
        and(
          eq(questionReports.userId, memberId),
          inArray(questionReports.status, LIVE_REPORT_STATUSES),
          inArray(questionReports.questionId, questionIds),
        ),
      )
      .orderBy(asc(questionReports.id))
      .for("update");
    for (const row of lockedReports) lockedReportIds.add(row.id);
  }

  // 3. The member's users row.
  const [member] = await tx
    .select({
      id: users.id,
      role: users.role,
      contributionsRevokedAt: users.contributionsRevokedAt,
    })
    .from(users)
    .where(eq(users.id, memberId))
    .for("update");

  if (!member) return { status: "not_found" };
  if (member.id === adminId || member.role === "admin") {
    return { status: "target_is_admin" };
  }
  if (member.contributionsRevokedAt !== null) {
    const manual = await listManualLookQuestions(tx, memberId, consensus);
    return {
      status: "already_revoked",
      reportsReverted: 0,
      reviewsReverted: 0,
      changesUndone: 0,
      changesManual: manual.changesManual,
      changesQuarantined: 0,
      manualQuestions: manual.manualQuestions,
    };
  }

  // 4. A report or review on a question we have not locked committed before
  // the users lock: never lock out of order, start again with the union.
  const lockedSet = new Set(questionIds);
  const current = await findAffectedQuestionIds(tx, memberId);
  if (current.some((id) => !lockedSet.has(id))) {
    throw new LockSetGrew([...new Set([...questionIds, ...current])].sort((a, b) => a - b));
  }

  // The same for live reports: one that committed on an already locked
  // question after step 2 is not locked, and a moderator may be holding it
  // while waiting for this member's row. Writing would wait for that moderator
  // who waits for us. Restart: the rollback frees the member's row first.
  const liveNow = await tx
    .select({ id: questionReports.id })
    .from(questionReports)
    .where(
      and(
        eq(questionReports.userId, memberId),
        inArray(questionReports.status, LIVE_REPORT_STATUSES),
      ),
    );
  if (liveNow.some((r) => !lockedReportIds.has(r.id))) {
    throw new LockSetGrew(questionIds);
  }

  const plan = await buildPlan(tx, memberId, questionsById, consensus);

  if (
    expected !== undefined &&
    (expected.reportsCount !== plan.liveReportIds.length ||
      expected.reviewsCount !== plan.liveReviewIds.length ||
      expected.changesUndone !== plan.changesUndone ||
      expected.changesManual !== plan.changesManual ||
      expected.changesQuarantined !== plan.changesQuarantined)
  ) {
    return {
      status: "plan_changed",
      reportsCount: plan.liveReportIds.length,
      reviewsCount: plan.liveReviewIds.length,
      changesUndone: plan.changesUndone,
      changesManual: plan.changesManual,
      changesQuarantined: plan.changesQuarantined,
      manualQuestions: plan.manualQuestions,
    };
  }

  // 5. Writes. Set-based by user_id: with the users row held no report or
  // review of this member can still arrive, and every one that committed
  // earlier is caught, not only the ids read first.
  const revertedReports = await tx
    .update(questionReports)
    .set({ status: "reverted" })
    .where(
      and(
        eq(questionReports.userId, memberId),
        inArray(questionReports.status, LIVE_REPORT_STATUSES),
      ),
    )
    .returning({ id: questionReports.id });

  const revertedReviews = await tx
    .update(questionReviews)
    .set({ revertedAt: sql`now()`, revertedByUserId: adminId })
    .where(and(eq(questionReviews.userId, memberId), isNull(questionReviews.revertedAt)))
    .returning({ id: questionReviews.id });

  for (const write of plan.writes) {
    switch (write.kind) {
      case "set_status":
        await tx.update(questions).set({ status: write.status }).where(eq(questions.id, write.questionId));
        break;
      case "set_clue":
        await tx.update(questions).set({ clue: write.clue }).where(eq(questions.id, write.questionId));
        break;
      case "set_difficulty":
        await tx
          .update(questions)
          .set({ difficulty: write.difficulty })
          .where(eq(questions.id, write.questionId));
        break;
      case "remove_answer":
        await tx.delete(acceptedAnswers).where(eq(acceptedAnswers.id, write.answerId));
        break;
      case "restore_answer":
        await tx.insert(acceptedAnswers).values({
          questionId: write.questionId,
          answerText: write.answerText,
          normalizedAnswer: write.normalizedAnswer,
          isCanonical: write.isCanonical,
          origin: write.origin,
        });
        break;
      case "quarantine":
        await writeConsensusQuarantine(tx, write);
        break;
    }
  }

  if (plan.revertedRevisionIds.length > 0) {
    await tx
      .update(questionRevisions)
      .set({ revertedAt: sql`now()`, revertedByUserId: adminId })
      .where(inArray(questionRevisions.id, plan.revertedRevisionIds));
  }

  await tx.update(users).set({ contributionsRevokedAt: sql`now()` }).where(eq(users.id, memberId));

  return {
    status: "revoked",
    reportsReverted: revertedReports.length,
    reviewsReverted: revertedReviews.length,
    changesUndone: plan.changesUndone,
    changesManual: plan.changesManual,
    changesQuarantined: plan.changesQuarantined,
    manualQuestions: plan.manualQuestions,
  };
}
