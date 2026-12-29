/**
 * Single server entry point for recording an answer (or pass) for a letter.
 * Separated from the route handler because `auth()` cannot run in plain tests;
 * auth stays in the route and passes a verified `userId` here.
 *
 * INVARIANT: `question_stats` and `rejected_answers` counters increment ONLY
 * when the `game_answers` row transitions. The session lock serializes turn
 * selection, answer updates, and finishing the game.
 *
 * `shown` increments the FIRST time a question reaches a non-unanswered state
 * in this session (correct, wrong, or pass), never at game creation (see
 * lib/create-game.ts). Only a transition from `unanswered` increases `shown`.
 * Unreached letters never count.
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
import { ALPHABETS } from "./alphabet";
import {
  matchAnswer,
  OPEN_OUTCOMES,
  resolveOutcome,
  type GameAnswerOutcome,
} from "./answer";
import { GAME_DURATION_MS } from "./countdown";
import { gameAnswerTouchOrder, ownsSession } from "./create-game";
import { db } from "./db";
import { pickNextLetter, type RingState } from "./ring";

/**
 * Grace window added on top of `GAME_DURATION_MS` on the server so an answer
 * sent right at the buzzer is not rejected due to network latency.
 */
export const SERVER_GAME_GRACE_MS = 15_000;

const MAX_SESSION_AGE_MS = GAME_DURATION_MS + SERVER_GAME_GRACE_MS;

/**
 * Elapsed time since the previous touch (prior pass or session start) in ms,
 * computed entirely from the database clock. Use the start of the answer
 * UPDATE so time spent waiting for the session lock cannot reorder touches.
 *
 * `greatest(0, ...)`: even if the DB clock steps backward (NTP adjustment),
 * elapsed time cannot be negative and poison `avg_answer_ms`.
 *
 * Column references in an UPDATE's SET clause see the OLD row values, so
 * `answeredAt` here is the previous touch, not the value being written.
 */
const ELAPSED_SINCE_PREVIOUS_TOUCH_MS = sql<number>`greatest(0, round(extract(epoch from (statement_timestamp() - coalesce(${gameAnswers.answeredAt}, (select ${gameSessions.startedAt} from ${gameSessions} where ${gameSessions.id} = ${gameAnswers.sessionId})))) * 1000))::int`;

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
  | { status: "out_of_turn" }
  /** The session was finished or expired: its answer key is out, no answer is taken. */
  | { status: "finished" };

export async function recordAnswer(input: RecordAnswerInput): Promise<RecordAnswerResult> {
  const { sessionId, questionId } = input;

  const submitted = input.answer?.trim() ?? "";
  const isPass = submitted.length === 0 || input.explicitPass;

  const [session] = await db
    .select({
      userId: gameSessions.userId,
      guestKeyHash: gameSessions.guestKeyHash,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(and(eq(gameAnswers.sessionId, sessionId), eq(gameAnswers.questionId, questionId)))
    .limit(1);

  if (!session) return { status: "not_found" };

  // Session ownership: sessionId is a guessable integer; without verifying
  // ownership anyone could write answers into another player's game.
  const owner = { userId: input.userId, guestKeyHash: input.guestKeyHash ?? null };
  if (!ownsSession(owner, session)) return { status: "forbidden" };

  return db.transaction(async (tx): Promise<RecordAnswerResult> => {
    // Lock before reading the ring so concurrent submissions and finishGame
    // observe a consistent turn. Lock order: session, answer, then statistics.
    const [sessionRow] = await tx
      .select({
        locale: gameSessions.locale,
        endedAt: gameSessions.endedAt,
        expired: sql<boolean>`now() >= ${gameSessions.startedAt} + (${MAX_SESSION_AGE_MS} * interval '1 millisecond')`,
      })
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId))
      .for("no key update");

    if (!sessionRow || sessionRow.endedAt !== null || sessionRow.expired) {
      return { status: "finished" };
    }

    const rows = await tx
      .select({
        id: gameAnswers.id,
        questionId: gameAnswers.questionId,
        letter: gameAnswers.letter,
        outcome: gameAnswers.outcome,
        answeredAt: sql<string | null>`${gameAnswers.answeredAt}::text`,
      })
      .from(gameAnswers)
      .where(eq(gameAnswers.sessionId, sessionId))
      .orderBy(...gameAnswerTouchOrder);
    const current = rows.find((row) => row.questionId === questionId);
    if (!current) return { status: "not_found" };
    if (!OPEN_OUTCOMES.some((outcome) => outcome === current.outcome)) {
      return { status: "ok", outcome: current.outcome };
    }

    const last = rows[0]?.answeredAt ? rows[0] : null;
    const ring: RingState = Object.fromEntries(
      rows.map(({ letter, outcome }) => [letter, outcome === "unanswered" ? "idle" : outcome]),
    );
    if (current.letter !== pickNextLetter(ring, ALPHABETS[sessionRow.locale], last?.letter ?? null)) {
      // Retrying the pass that advanced the turn leaves the cursor where it is.
      if (isPass && current.outcome === "passed" && current.id === last?.id) {
        return { status: "ok", outcome: "passed" };
      }
      return { status: "out_of_turn" };
    }

    let isCorrect = false;
    if (!isPass) {
      const accepted = await tx
        .select({ normalizedAnswer: acceptedAnswers.normalizedAnswer })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, questionId));
      isCorrect = matchAnswer(submitted, new Set(accepted.map((a) => a.normalizedAnswer)));
    }
    const result = resolveOutcome(
      current.outcome,
      isPass ? { type: "pass" } : { type: "answer", isCorrect },
    );
    const [updated] = await tx
      .update(gameAnswers)
      .set({
        submittedAnswer: submitted || null,
        outcome: result.outcome,
        // Keep touches ordered even if the database clock steps back.
        answeredAt: sql`greatest(statement_timestamp(), ${last?.answeredAt ?? null}::timestamptz + interval '1 microsecond')`,
        elapsedMs: ELAPSED_SINCE_PREVIOUS_TOUCH_MS,
      })
      .where(and(eq(gameAnswers.id, current.id), eq(gameAnswers.outcome, current.outcome)))
      .returning({ elapsedMs: gameAnswers.elapsedMs });
    if (!updated) return { status: "not_found" };

    // A pass on a later lap updates the cursor and elapsed time once per turn.
    if (isPass && current.outcome === "passed") return { status: "ok", outcome: "passed" };

    const shownDelta = current.outcome === "unanswered" ? 1 : 0;
    const elapsedMs = updated.elapsedMs ?? 0;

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
            avgAnswerMs: sql`round((coalesce(${questionStats.avgAnswerMs}, 0)::numeric * (${questionStats.correct} + ${questionStats.wrong}) + ${elapsedMs}) / (${questionStats.correct} + ${questionStats.wrong} + 1))::int`,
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
        current.outcome === "unanswered" && elapsedMs <= INSTANT_PASS_MS ? 1 : 0;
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
