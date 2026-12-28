/**
 * The game a player left without finishing (reload, logo click), so the play
 * page can put them back into it. The time already used comes from the database
 * clock: leaving the page never stops or refills the timer.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { gameAnswers, gameSessions, questions } from "../db/schema";
import type { GameAnswerOutcome } from "./answer";
import { GAME_DURATION_MS } from "./countdown";
import type { GameLocale, GameOwner } from "./create-game";
import { db } from "./db";

export type RunningGame = {
  sessionId: number;
  elapsedMs: number;
  /** Letter answered or passed last: play goes on after it. Null when none was. */
  lastLetter: string | null;
  questions: { questionId: number; letter: string; clue: string; outcome: GameAnswerOutcome }[];
};

export async function findRunningGame(
  owner: GameOwner,
  locale: GameLocale,
): Promise<RunningGame | null> {
  // Same ownership rule as ownsSession (lib/create-game.ts).
  if (owner.userId === null && owner.guestKeyHash === null) return null;
  const mine =
    owner.userId !== null
      ? eq(gameSessions.userId, owner.userId)
      : and(isNull(gameSessions.userId), eq(gameSessions.guestKeyHash, owner.guestKeyHash!));

  const [session] = await db
    .select({
      id: gameSessions.id,
      elapsedMs: sql<number>`greatest(0, round(extract(epoch from (now() - ${gameSessions.startedAt})) * 1000))::int`,
    })
    .from(gameSessions)
    .where(
      and(
        mine,
        eq(gameSessions.locale, locale),
        isNull(gameSessions.endedAt),
        sql`now() < ${gameSessions.startedAt} + (${GAME_DURATION_MS} * interval '1 millisecond')`,
      ),
    )
    .orderBy(desc(gameSessions.id))
    .limit(1);
  if (!session) return null;

  const rows = await db
    .select({
      questionId: gameAnswers.questionId,
      letter: gameAnswers.letter,
      clue: questions.clue,
      outcome: gameAnswers.outcome,
      answeredAt: gameAnswers.answeredAt,
    })
    .from(gameAnswers)
    .innerJoin(questions, eq(gameAnswers.questionId, questions.id))
    .where(eq(gameAnswers.sessionId, session.id));

  let last: (typeof rows)[number] | null = null;
  for (const row of rows) {
    if (row.answeredAt && (!last?.answeredAt || row.answeredAt > last.answeredAt)) last = row;
  }

  return {
    sessionId: session.id,
    elapsedMs: session.elapsedMs,
    lastLetter: last?.letter ?? null,
    questions: rows.map(({ questionId, letter, clue, outcome }) => ({
      questionId,
      letter,
      clue,
      outcome,
    })),
  };
}
