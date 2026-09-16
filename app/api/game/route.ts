import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { gameAnswers, gameSessions, questionStats, questions } from "../../../db/schema";
import { db } from "../../../lib/db";
import { pickOneQuestionPerLetter } from "../../../lib/questions";

export async function POST() {
  const activeQuestions = await db
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(eq(questions.status, "active"));

  const selected = pickOneQuestionPerLetter(activeQuestions);

  const sessionId = await db.transaction(async (tx) => {
    const [session] = await tx
      .insert(gameSessions)
      .values({})
      .returning({ id: gameSessions.id });

    if (selected.length > 0) {
      await tx.insert(gameAnswers).values(
        selected.map((q) => ({
          sessionId: session.id,
          questionId: q.id,
          letter: q.letter,
        })),
      );

      for (const q of selected) {
        await tx
          .insert(questionStats)
          .values({ questionId: q.id, shown: 1 })
          .onConflictDoUpdate({
            target: questionStats.questionId,
            set: { shown: sql`${questionStats.shown} + 1`, updatedAt: new Date() },
          });
      }
    }

    return session.id;
  });

  return NextResponse.json({
    sessionId,
    questions: selected.map((q) => ({
      questionId: q.id,
      letter: q.letter,
      clue: q.clue,
    })),
  });
}
