/**
 * Creates a new game session: inserts the session row and pre-inserts one
 * `game_answers` row (`outcome='unanswered'`) per selected question. Separated
 * from the route handler because `auth()` cannot run in plain tests.
 *
 * `question_stats.shown` is NOT incremented here: opening `/play` and closing
 * it without playing must not inflate `shown` or depress solve rates. `shown`
 * increments only when a question first resolves in a session
 * (lib/record-answer.ts).
 */
import { desc, sql } from "drizzle-orm";

import { gameAnswers, gameSessions, locale as localeEnum } from "../db/schema";
import { db } from "./db";

export type SelectedQuestion = { id: number; letter: string };

/** Pool locale; derived from the DB enum so valid values stay in sync. */
export type GameLocale = (typeof localeEnum.enumValues)[number];

/** Use database timestamp precision and break ties consistently for existing games. */
export const gameAnswerTouchOrder = [
  sql`${gameAnswers.answeredAt} desc nulls last`,
  desc(gameAnswers.id),
] as const;

/**
 * Who a game belongs to: a signed-in user (`userId`) or a guest
 * (`guestKeyHash`, SHA-256 of the guest cookie; see lib/guest.ts).
 */
export type GameOwner = { userId: string | null; guestKeyHash: string | null };

/**
 * Session ownership. Session ids are guessable numbers and finishing a game
 * returns its answer key, so every read or write of a game checks this.
 * A user owns only their own games; a guest owns only guest games (no user)
 * with the same key hash.
 */
export function ownsSession(
  owner: GameOwner,
  session: { userId: string | null; guestKeyHash: string | null },
): boolean {
  if (owner.userId !== null) return session.userId === owner.userId;
  return (
    owner.guestKeyHash !== null &&
    session.userId === null &&
    session.guestKeyHash === owner.guestKeyHash
  );
}

export async function createGameSession(
  userId: string | null,
  selected: readonly SelectedQuestion[],
  gameLocale: GameLocale = "tr",
  guestKeyHash: string | null = null,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [gameSession] = await tx
      .insert(gameSessions)
      .values({ userId, locale: gameLocale, guestKeyHash: userId === null ? guestKeyHash : null })
      .returning({ id: gameSessions.id });

    if (selected.length > 0) {
      await tx.insert(gameAnswers).values(
        selected.map((q) => ({
          sessionId: gameSession.id,
          questionId: q.id,
          letter: q.letter,
        })),
      );
    }

    return gameSession.id;
  });
}
