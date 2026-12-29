/**
 * Server-side implementation of the dictionary/question review mode: which
 * question is shown to a member, and what a verdict does.
 *
 * The queue (GET) never exposes the whole pool: it only returns active
 * questions from the member's own FINISHED games that they have not yet
 * judged. Questions with the fewest live verdicts come first.
 *
 * Submitting a verdict (POST) is idempotent on repeat verdicts and updates on
 * opinion change (`unique (question_id, user_id)`). Consensus — at least
 * `minBrokenVerdicts` live `broken` verdicts and `broken >= brokenOverSound * sound`
 * — is evaluated inside a single transaction while locking the question row
 * (same style as lib/resolve-report.ts). Thresholds live in
 * lib/moderation-thresholds.ts; a "live" verdict is un-reverted and from a
 * member whose contributions have not been revoked.
 */
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";

import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionRevisions,
  questionReviews,
  questions,
  users,
} from "../db/schema";
import { compareByAlphabet } from "./alphabet";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";
import {
  isConsensusMet,
  REVIEW_CONSENSUS,
  type ReviewConsensusThresholds,
} from "./moderation-thresholds";
import type { QuestionStatus } from "./moderation-types";
import type { Locale } from "./texts";

/** The three verdicts a member can submit; `"unsure"` carries no penalty. */
export type Verdict = "sound" | "broken" | "unsure";

export type ReviewQuestion = {
  questionId: number;
  /** Pool the clue belongs to: its letters take that language's capitals. */
  locale: Locale;
  letter: string;
  clue: string;
  /** Canonical answer shown to the reviewer. */
  answer: string | null;
};

/** Live review: neither reverted nor from a revoked member. */
function isLiveReview() {
  return and(isNull(questionReviews.revertedAt), isNull(users.contributionsRevokedAt));
}

/** Live verdict count per question, used to order the queue. */
async function liveVerdictCountsByQuestion(): Promise<Map<number, number>> {
  const rows = await db
    .select({ questionId: questionReviews.questionId, count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(isLiveReview())
    .groupBy(questionReviews.questionId);

  return new Map(rows.map((row) => [row.questionId, row.count]));
}

/**
 * Whether the question appeared in one of the member's FINISHED games.
 */
function playedInFinishedGame(userId: string) {
  return db
    .select({ one: sql`1` })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(
      and(
        eq(gameAnswers.questionId, questions.id),
        eq(gameSessions.userId, userId),
        isNotNull(gameSessions.endedAt),
      ),
    );
}

/** Whether the member has already judged this question (even if later reverted). */
function alreadyJudgedBy(userId: string) {
  return db
    .select({ one: sql`1` })
    .from(questionReviews)
    .where(and(eq(questionReviews.questionId, questions.id), eq(questionReviews.userId, userId)));
}

/**
 * Picks the next question to review: active, played in a finished game by
 * `userId`, not yet judged by `userId`, ordered by fewest live verdicts, then
 * Turkish alphabet order, then question id.
 */
export async function pickReviewQuestion(userId: string): Promise<ReviewQuestion | null> {
  const candidates = await db
    .select({
      questionId: questions.id,
      locale: questions.locale,
      letter: questions.letter,
      clue: questions.clue,
    })
    .from(questions)
    .where(
      and(
        eq(questions.status, "active"),
        exists(playedInFinishedGame(userId)),
        notExists(alreadyJudgedBy(userId)),
      ),
    );

  if (candidates.length === 0) return null;

  const liveVerdicts = await liveVerdictCountsByQuestion();
  candidates.sort(
    (a, b) =>
      (liveVerdicts.get(a.questionId) ?? 0) - (liveVerdicts.get(b.questionId) ?? 0) ||
      compareByAlphabet(a.letter, b.letter) ||
      a.questionId - b.questionId,
  );

  const chosen = candidates[0];

  // Canonical answer first; falls back to the first accepted answer.
  const [answer] = await db
    .select({ answerText: acceptedAnswers.answerText })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, chosen.questionId))
    .orderBy(desc(acceptedAnswers.isCanonical), asc(acceptedAnswers.id))
    .limit(1);

  return {
    questionId: chosen.questionId,
    locale: chosen.locale,
    letter: chosen.letter,
    clue: chosen.clue,
    answer: answer?.answerText ?? null,
  };
}

/**
 * Number of verdicts submitted by `userId` today (Europe/Istanbul calendar day,
 * measured on the DB clock).
 */
export async function countJudgedToday(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .where(
      and(
        eq(questionReviews.userId, userId),
        sql`(${questionReviews.createdAt} at time zone 'Europe/Istanbul')::date
            = (now() at time zone 'Europe/Istanbul')::date`,
      ),
    );
  return row?.count ?? 0;
}

/**
 * Gate shared between GET and POST: question must be active and played in a
 * finished game by `userId`. Re-submitting or changing a verdict is allowed.
 */
export async function canReviewQuestion(userId: string, questionId: number): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(questions)
    .where(
      and(
        eq(questions.id, questionId),
        eq(questions.status, "active"),
        exists(playedInFinishedGame(userId)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Live verdict counts broken down by verdict; missing keys default to 0. */
async function liveVerdictCounts(executor: DbExecutor, questionId: number) {
  const rows = await executor
    .select({ verdict: questionReviews.verdict, count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(
      and(
        eq(questionReviews.questionId, questionId),
        isNull(questionReviews.revertedAt),
        isNull(users.contributionsRevokedAt),
      ),
    )
    .groupBy(questionReviews.verdict);

  const counts: Record<Verdict, number> = { sound: 0, broken: 0, unsure: 0 };
  for (const row of rows) counts[row.verdict] = row.count;
  return counts;
}

export type LiveVerdictTally = { broken: number; sound: number };

/**
 * Live `broken` and `sound` counts per question for triage (lib/moderation-triage.ts).
 */
export async function liveVerdictTallies(): Promise<Map<number, LiveVerdictTally>> {
  const rows = await db
    .select({
      questionId: questionReviews.questionId,
      verdict: questionReviews.verdict,
      count: sql<number>`count(*)::int`,
    })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(
      and(
        // Only `broken` and `sound` enter the consensus rule; `unsure` is excluded.
        inArray(questionReviews.verdict, ["broken", "sound"]),
        isNull(questionReviews.revertedAt),
        isNull(users.contributionsRevokedAt),
      ),
    )
    .groupBy(questionReviews.questionId, questionReviews.verdict);

  const tallies = new Map<number, LiveVerdictTally>();
  for (const row of rows) {
    const tally = tallies.get(row.questionId) ?? { broken: 0, sound: 0 };
    if (row.verdict === "broken") tally.broken = row.count;
    if (row.verdict === "sound") tally.sound = row.count;
    tallies.set(row.questionId, tally);
  }
  return tallies;
}

export type RecordReviewResult =
  /** Verdict recorded; consensus not met. */
  | { status: "recorded" }
  /** Verdict recorded and met consensus: question moved to quarantined. */
  | { status: "quarantined"; revisionId: number }
  /** Question disappeared before row lock was acquired. */
  | { status: "question_gone" }
  /** Question is no longer active once locked (route returns 403). */
  | { status: "question_not_active" }
  /** Member's contributions were revoked once locked (route returns 403). */
  | { status: "member_revoked" };

/**
 * The consensus quarantine write: moves the question to `quarantined` and
 * records the `status_changed` revision that says why. Shared by
 * `recordReview` (a verdict crossed the threshold) and the contribution
 * revocation (lib/revoke-contributions.ts: removing a `sound` verdict did), so
 * the two can never leave a different trail. Returns the new revision's id.
 */
export async function writeConsensusQuarantine(
  executor: DbExecutor,
  input: {
    questionId: number;
    /** The status the row carries right before this write; recorded as `before`. */
    beforeStatus: QuestionStatus;
    broken: number;
    sound: number;
  },
): Promise<number> {
  await executor
    .update(questions)
    .set({ status: "quarantined" })
    .where(eq(questions.id, input.questionId));

  const [revision] = await executor
    .insert(questionRevisions)
    .values({
      questionId: input.questionId,
      type: "status_changed",
      before: { status: input.beforeStatus },
      after: { status: "quarantined" },
      // Reason is shown in the moderation UI history.
      reason: `Üye konsensüsü: ${input.broken} hatalı, ${input.sound} sağlam hüküm.`,
      // appliedByUserId is intentionally null for automated consensus.
    })
    .returning({ id: questionRevisions.id });

  return revision.id;
}

/**
 * Records a verdict and applies consensus quarantine in one transaction.
 *
 * LOCK ORDER: `questions` (`FOR NO KEY UPDATE`) -> `users` (`FOR SHARE`),
 * matching `lib/revoke-contributions.ts` so concurrent revocations and reviews
 * never deadlock. Both active status and non-revoked membership are rechecked
 * under the locks, and identical repeat verdicts are no-ops.
 */
export async function recordReview(input: {
  userId: string;
  questionId: number;
  verdict: Verdict;
  consensus?: Readonly<ReviewConsensusThresholds>;
}): Promise<RecordReviewResult> {
  const { userId, questionId, verdict } = input;
  const consensus = input.consensus ?? REVIEW_CONSENSUS;

  return db.transaction(async (tx) => {
    // Lock 1/2: question row.
    const [question] = await tx
      .select({ status: questions.status })
      .from(questions)
      .where(eq(questions.id, questionId))
      .for("no key update");
    if (!question) return { status: "question_gone" };

    // Lock 2/2: reviewer row. `FOR SHARE` serializes with `revokeContributions`.
    const [reviewer] = await tx
      .select({ revokedAt: users.contributionsRevokedAt })
      .from(users)
      .where(eq(users.id, userId))
      .for("share");
    if (!reviewer || reviewer.revokedAt !== null) return { status: "member_revoked" };
    if (question.status !== "active") return { status: "question_not_active" };

    // Identical repeat verdict: leave row untouched and do not re-run consensus.
    const [existing] = await tx
      .select({ verdict: questionReviews.verdict })
      .from(questionReviews)
      .where(and(eq(questionReviews.questionId, questionId), eq(questionReviews.userId, userId)));
    if (existing?.verdict === verdict) return { status: "recorded" };

    await tx
      .insert(questionReviews)
      .values({ questionId, userId, verdict })
      .onConflictDoUpdate({
        target: [questionReviews.questionId, questionReviews.userId],
        set: { verdict },
      });

    const live = await liveVerdictCounts(tx, questionId);

    // `unsure` does not count toward either side.
    if (!isConsensusMet(live.broken, live.sound, consensus)) {
      return { status: "recorded" };
    }

    const revisionId = await writeConsensusQuarantine(tx, {
      questionId,
      beforeStatus: question.status,
      broken: live.broken,
      sound: live.sound,
    });

    return { status: "quarantined", revisionId };
  });
}
