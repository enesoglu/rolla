/**
 * Closes a game session: writes results to `game_sessions` and returns the
 * answer key. Separated from the route handler because `auth()` cannot run in
 * plain tests; auth stays in the route and passes a verified `userId` here.
 *
 * Does NOT touch `question_stats`: finishing a game never marks unreached
 * questions as "shown" (see lib/record-answer.ts).
 */
import { eq, inArray, sql } from "drizzle-orm";

import { acceptedAnswers, gameAnswers, gameSessions, questions } from "../db/schema";
import { ALPHABETS } from "./alphabet";
import { GAME_DURATION_MS } from "./countdown";
import { ownsSession } from "./create-game";
import { db } from "./db";
import {
  buildAnswerKey,
  summarizeSession,
  type AnswerKeyItem,
  type SessionSummary,
} from "./session";

const MAX_DURATION_SECONDS = Math.floor(GAME_DURATION_MS / 1000);

export type FinishGameResult =
  | {
      status: "ok";
      result: SessionSummary & {
        sessionId: number;
        durationSeconds: number;
        answerKey: AnswerKeyItem[];
      };
    }
  | { status: "not_found" }
  | { status: "forbidden" };

export async function finishGame(input: {
  /** Signed-in user, or null for a guest. */
  userId: string | null;
  /** The guest's key hash (lib/guest.ts); absent for signed-in players. */
  guestKeyHash?: string | null;
  sessionId: number;
}): Promise<FinishGameResult> {
  const { sessionId } = input;

  const [session] = await db
    .select({
      userId: gameSessions.userId,
      guestKeyHash: gameSessions.guestKeyHash,
      locale: gameSessions.locale,
    })
    .from(gameSessions)
    .where(eq(gameSessions.id, sessionId))
    .limit(1);

  if (!session) return { status: "not_found" };

  // This endpoint returns the answer key; without verifying ownership anyone
  // could guess session IDs and read another player's answers.
  const owner = { userId: input.userId, guestKeyHash: input.guestKeyHash ?? null };
  if (!ownsSession(owner, session)) return { status: "forbidden" };

  const { rows, summary, durationSeconds } = await db.transaction(async (tx) => {
    // Lock the session row FOR UPDATE so concurrent `recordAnswer`
    // calls either finish before we read `game_answers` or wait and see `endedAt`
    // set, and concurrent `finishGame` calls serialize idempotently.
    const [locked] = await tx
      .select({
        endedAt: gameSessions.endedAt,
        durationSeconds: gameSessions.durationSeconds,
      })
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId))
      .for("update");

    const answerRows = await tx
      .select({
        outcome: gameAnswers.outcome,
        letter: gameAnswers.letter,
        questionId: gameAnswers.questionId,
        submittedAnswer: gameAnswers.submittedAnswer,
        clue: sql<string>`coalesce(${gameAnswers.questionSnapshot}->>'clue', ${questions.clue})`,
        questionSnapshot: gameAnswers.questionSnapshot,
      })
      .from(gameAnswers)
      .innerJoin(questions, eq(gameAnswers.questionId, questions.id))
      .where(eq(gameAnswers.sessionId, sessionId));

    const computedSummary = summarizeSession(answerRows);

    if (locked && locked.endedAt !== null) {
      return {
        rows: answerRows,
        summary: computedSummary,
        durationSeconds: locked.durationSeconds ?? 0,
      };
    }

    // `endedAt` and `durationSeconds` share the DB clock in the same UPDATE,
    // clamped to [0, MAX_DURATION_SECONDS] against NTP steps or overdue rounds.
    const [ended] = await tx
      .update(gameSessions)
      .set({
        endedAt: sql`now()`,
        durationSeconds: sql<number>`least(${MAX_DURATION_SECONDS}, greatest(0, round(extract(epoch from (now() - ${gameSessions.startedAt}))))::int)`,
        correctCount: computedSummary.correctCount,
        wrongCount: computedSummary.wrongCount,
        passCount: computedSummary.passCount,
      })
      .where(eq(gameSessions.id, sessionId))
      .returning({ durationSeconds: gameSessions.durationSeconds });

    return {
      rows: answerRows,
      summary: computedSummary,
      durationSeconds: ended?.durationSeconds ?? 0,
    };
  });

  const questionIds = rows.filter((r) => r.questionSnapshot === null).map((r) => r.questionId);
  const answers = questionIds.length
    ? await db
        .select({
          questionId: acceptedAnswers.questionId,
          answerText: acceptedAnswers.answerText,
          isCanonical: acceptedAnswers.isCanonical,
        })
        .from(acceptedAnswers)
        .where(inArray(acceptedAnswers.questionId, questionIds))
    : [];

  const dealtAnswers = rows.flatMap(({ questionId, questionSnapshot }) =>
    questionSnapshot?.answers.map((answer) => ({ questionId, ...answer })) ?? [],
  );
  const answerKey = buildAnswerKey(rows, [...answers, ...dealtAnswers], ALPHABETS[session.locale]);

  return {
    status: "ok",
    result: { sessionId, ...summary, durationSeconds, answerKey },
  };
}
