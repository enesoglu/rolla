/**
 * Single server entry point for recording an answer (or pass) for a letter.
 * Separated from the route handler because `auth()` cannot run in plain tests;
 * auth stays in the route and passes a verified `userId` here.
 *
 * INVARIANT: `question_stats` and `rejected_answers` counters increment ONLY
 * when the `game_answers` row ACTUALLY transitions. Decisions are never made
 * by read-then-write (two requests could read the same stale state and both
 * write); the write itself decides via conditional `UPDATE ... WHERE outcome
 * IN (...) RETURNING`. If no row is returned, another request resolved it first
 * and no counters increment. (Because `game_answers` rows are pre-inserted at
 * game start, we use a guarded UPDATE instead of `INSERT ... ON CONFLICT DO
 * NOTHING`.)
 *
 * `shown` increments the FIRST time a question reaches a non-unanswered state
 * in this session (correct, wrong, or pass), never at game creation (see
 * lib/create-game.ts). "First time" also comes from the guarded write: it is
 * true only when claimed from `unanswered`, not from `passed` (pass -> later
 * answer). Unreached letters never count.
 */
import { and, eq, sql } from "drizzle-orm";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionStats,
  rejectedAnswers,
} from "../db/schema";
import {
  matchAnswer,
  OPEN_OUTCOMES,
  resolveOutcome,
  type GameAnswerOutcome,
} from "./answer";
import { GAME_DURATION_MS } from "./countdown";
import { ownsSession } from "./create-game";
import { db } from "./db";

/**
 * Grace window added on top of `GAME_DURATION_MS` on the server so an answer
 * sent right at the buzzer is not rejected due to network latency.
 */
export const SERVER_GAME_GRACE_MS = 15_000;

const MAX_SESSION_AGE_MS = GAME_DURATION_MS + SERVER_GAME_GRACE_MS;

/**
 * Elapsed time since the previous touch (prior pass or session start) in ms,
 * computed ENTIRELY from the database clock: `now()` and the row/session
 * timestamps share the same clock so app-server skew never corrupts
 * `avg_answer_ms`.
 *
 * `greatest(0, ...)`: even if the DB clock steps backward (NTP adjustment),
 * elapsed time cannot be negative and poison `avg_answer_ms`.
 *
 * Column references in an UPDATE's SET clause see the OLD row values, so
 * `answeredAt` here is the previous touch, not the value being written.
 */
const ELAPSED_SINCE_PREVIOUS_TOUCH_MS = sql<number>`greatest(0, round(extract(epoch from (now() - coalesce(${gameAnswers.answeredAt}, (select ${gameSessions.startedAt} from ${gameSessions} where ${gameSessions.id} = ${gameAnswers.sessionId})))) * 1000))::int`;

/**
 * Instant-pass threshold (ms): a pass on first touch faster than this means
 * the player skipped without reading the clue. Feeds `question_stats.instant_pass`
 * and the triage rule in lib/moderation-thresholds.ts.
 */
export const INSTANT_PASS_MS = 2_000;

export type RecordAnswerInput = {
  /** Verified user from auth; null for a guest. */
  userId: string | null;
  /** Guest key hash (lib/guest.ts); null/absent for signed-in players. */
  guestKeyHash?: string | null;
  sessionId: number;
  questionId: number;
  /** Raw answer; empty or whitespace-only counts as a pass. */
  answer: string | undefined;
  /** Client explicitly requested a pass without submitting empty text. */
  explicitPass: boolean;
};

export type RecordAnswerResult =
  | { status: "ok"; outcome: GameAnswerOutcome }
  | { status: "not_found" }
  | { status: "forbidden" }
  /** The session was finished or expired: its answer key is out, no answer is taken. */
  | { status: "finished" };

export async function recordAnswer(input: RecordAnswerInput): Promise<RecordAnswerResult> {
  const { sessionId, questionId } = input;

  const submitted = input.answer?.trim() ?? "";
  const isPass = submitted.length === 0 || input.explicitPass;

  const [current] = await db
    .select({
      id: gameAnswers.id,
      outcome: gameAnswers.outcome,
      sessionUserId: gameSessions.userId,
      sessionGuestKeyHash: gameSessions.guestKeyHash,
      sessionEndedAt: gameSessions.endedAt,
      sessionExpired: sql<boolean>`now() >= ${gameSessions.startedAt} + (${MAX_SESSION_AGE_MS} * interval '1 millisecond')`,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(and(eq(gameAnswers.sessionId, sessionId), eq(gameAnswers.questionId, questionId)))
    .limit(1);

  if (!current) return { status: "not_found" };

  // Session ownership: sessionId is a guessable integer; without verifying
  // ownership anyone could write answers into another player's game.
  const owner = { userId: input.userId, guestKeyHash: input.guestKeyHash ?? null };
  const session = { userId: current.sessionUserId, guestKeyHash: current.sessionGuestKeyHash };
  if (!ownsSession(owner, session)) return { status: "forbidden" };

  // Game finished or expired: finishing returns the answer key, so no more
  // answers are accepted. Checked AFTER ownership so intruders still get 403.
  if (current.sessionEndedAt !== null || current.sessionExpired) {
    return { status: "finished" };
  }

  let isCorrect = false;
  if (!isPass) {
    const accepted = await db
      .select({ normalizedAnswer: acceptedAnswers.normalizedAnswer })
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, questionId));
    isCorrect = matchAnswer(submitted, new Set(accepted.map((a) => a.normalizedAnswer)));
  }

  const result = resolveOutcome(
    current.outcome,
    isPass ? { type: "pass" } : { type: "answer", isCorrect },
  );

  // Fast path: row is already terminal, no need to write. This read may be
  // stale; the real guard is the conditional UPDATE inside the transaction.
  if (!result.allowed) return { status: "ok", outcome: result.outcome };

  // `answeredAt` and `elapsedMs` share the DB clock (see ELAPSED_SINCE_PREVIOUS_TOUCH_MS).
  const values = {
    submittedAnswer: submitted || null,
    outcome: result.outcome,
    answeredAt: sql`now()`,
    elapsedMs: ELAPSED_SINCE_PREVIOUS_TOUCH_MS,
  };

  return db.transaction(async (tx): Promise<RecordAnswerResult> => {
    // Lock `game_sessions` FOR SHARE so concurrent `recordAnswer` calls do not
    // block each other, while `finishGame` (`UPDATE game_sessions`) serializes
    // with us. Lock order: `game_sessions` -> `game_answers` -> `question_stats`
    // / `rejected_answers`; `finishGame` does not update those child tables, so
    // no deadlock cycle is possible.
    const [sessionRow] = await tx
      .select({
        endedAt: gameSessions.endedAt,
        expired: sql<boolean>`now() >= ${gameSessions.startedAt} + (${MAX_SESSION_AGE_MS} * interval '1 millisecond')`,
      })
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId))
      .for("share");

    if (!sessionRow || sessionRow.endedAt !== null || sessionRow.expired) {
      return { status: "finished" };
    }

    // Try claiming the row from each open state in order so we know whether this
    // is the first resolution (UPDATE ... RETURNING cannot return the old value).
    // `unanswered` is always tried first. A pass only counts as "new" from an
    // untouched row: re-passing on the second lap refreshes `answeredAt`
    // without inflating `passed`. An answer transitions from any open state.
    const claimOrder: readonly GameAnswerOutcome[] = isPass
      ? ["unanswered"]
      : ["unanswered", ...OPEN_OUTCOMES.filter((state) => state !== "unanswered")];

    let claimedFrom: GameAnswerOutcome | null = null;
    let elapsedMs = 0;
    for (const from of claimOrder) {
      const claimed = await tx
        .update(gameAnswers)
        .set(values)
        .where(and(eq(gameAnswers.id, current.id), eq(gameAnswers.outcome, from)))
        .returning({ id: gameAnswers.id, elapsedMs: gameAnswers.elapsedMs });
      if (claimed.length > 0) {
        claimedFrom = from;
        elapsedMs = claimed[0].elapsedMs ?? 0;
        break;
      }
    }

    if (claimedFrom === null) {
      // Lost the race: another request resolved the row first. No counters.
      if (isPass) {
        // Re-passing an already-passed letter updates `answeredAt` (reference
        // for the eventual answer's `elapsedMs`) without incrementing `passed`.
        const refreshed = await tx
          .update(gameAnswers)
          .set(values)
          .where(and(eq(gameAnswers.id, current.id), eq(gameAnswers.outcome, "passed")))
          .returning({ id: gameAnswers.id });
        if (refreshed.length > 0) return { status: "ok", outcome: "passed" };
      }

      // Report the actually stored outcome, not the one we computed.
      const [stored] = await tx
        .select({ outcome: gameAnswers.outcome })
        .from(gameAnswers)
        .where(eq(gameAnswers.id, current.id));
      return { status: "ok", outcome: stored.outcome };
    }

    // Runs ONLY if we transitioned the row. `shown` increments only when the
    // question had never been touched in this session (`unanswered` -> *).
    const shownDelta = claimedFrom === "unanswered" ? 1 : 0;

    if (result.outcome === "correct" || result.outcome === "wrong") {
      await tx
        .insert(questionStats)
        .values({
          questionId,
          shown: shownDelta,
          correct: result.outcome === "correct" ? 1 : 0,
          wrong: result.outcome === "wrong" ? 1 : 0,
          avgAnswerMs: elapsedMs,
        })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            shown: sql`${questionStats.shown} + ${shownDelta}`,
            correct: sql`${questionStats.correct} + ${result.outcome === "correct" ? 1 : 0}`,
            wrong: sql`${questionStats.wrong} + ${result.outcome === "wrong" ? 1 : 0}`,
            // Mean computed in SQL from the row's own values under its row lock
            // so concurrent answers never overwrite each other's sample.
            avgAnswerMs: sql`(round((coalesce(${questionStats.avgAnswerMs}, 0) * (${questionStats.correct} + ${questionStats.wrong}) + ${elapsedMs})::numeric / (${questionStats.correct} + ${questionStats.wrong} + 1)))::int`,
            updatedAt: new Date(),
          },
        });

      if (result.outcome === "wrong") {
        const normalized = normalizeAnswer(submitted);
        if (normalized) {
          await tx
            .insert(rejectedAnswers)
            .values({ questionId, normalizedAnswer: normalized, count: 1 })
            .onConflictDoUpdate({
              target: [rejectedAnswers.questionId, rejectedAnswers.normalizedAnswer],
              set: {
                count: sql`${rejectedAnswers.count} + 1`,
                lastSeenAt: new Date(),
              },
            });
        }
      }
    } else {
      // Instant pass: skipped on first touch within INSTANT_PASS_MS.
      const instantPassDelta =
        claimedFrom === "unanswered" && elapsedMs <= INSTANT_PASS_MS ? 1 : 0;
      await tx
        .insert(questionStats)
        .values({ questionId, passed: 1, shown: shownDelta, instantPass: instantPassDelta })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            shown: sql`${questionStats.shown} + ${shownDelta}`,
            passed: sql`${questionStats.passed} + 1`,
            instantPass: sql`${questionStats.instantPass} + ${instantPassDelta}`,
            updatedAt: new Date(),
          },
        });
    }

    return { status: "ok", outcome: result.outcome };
  });
}
