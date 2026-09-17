import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { normalizeAnswer } from "../../../db/normalize";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionStats,
  rejectedAnswers,
} from "../../../db/schema";
import { matchAnswer, resolveOutcome } from "../../../lib/answer";
import { db } from "../../../lib/db";

type AnswerRequestBody = {
  sessionId?: number;
  questionId?: number;
  answer?: string;
  outcome?: "passed";
};

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  const body = (await request.json()) as AnswerRequestBody;
  const { sessionId, questionId } = body;

  if (!sessionId || !questionId) {
    return NextResponse.json({ error: "sessionId ve questionId zorunlu" }, { status: 400 });
  }

  const submitted = body.answer?.trim() ?? "";
  const isPass = submitted.length === 0 || body.outcome === "passed";

  const [current] = await db
    .select({
      id: gameAnswers.id,
      outcome: gameAnswers.outcome,
      answeredAt: gameAnswers.answeredAt,
      sessionStartedAt: gameSessions.startedAt,
      sessionUserId: gameSessions.userId,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(and(eq(gameAnswers.sessionId, sessionId), eq(gameAnswers.questionId, questionId)))
    .limit(1);

  if (!current) {
    return NextResponse.json({ error: "oturumda bu soru yok" }, { status: 404 });
  }

  // Oturum sahipliği: sessionId tahmin edilebilir bir sayı, sahibini
  // doğrulamazsak herkes başkasının oyununa cevap yazabilir.
  if (current.sessionUserId !== authSession.user.id) {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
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

  if (!result.allowed) {
    return NextResponse.json({ outcome: result.outcome });
  }

  const referenceTime = current.answeredAt ?? current.sessionStartedAt;
  const elapsedMs = Date.now() - referenceTime.getTime();

  await db.transaction(async (tx) => {
    await tx
      .update(gameAnswers)
      .set({
        submittedAnswer: submitted || null,
        outcome: result.outcome,
        answeredAt: new Date(),
        elapsedMs,
      })
      .where(eq(gameAnswers.id, current.id));

    if (result.outcome === "correct" || result.outcome === "wrong") {
      const [stats] = await tx
        .select({
          correct: questionStats.correct,
          wrong: questionStats.wrong,
          avgAnswerMs: questionStats.avgAnswerMs,
        })
        .from(questionStats)
        .where(eq(questionStats.questionId, questionId))
        .limit(1);

      const priorAnswered = (stats?.correct ?? 0) + (stats?.wrong ?? 0);
      const priorAvg = stats?.avgAnswerMs ?? elapsedMs;
      const newAvg = Math.round((priorAvg * priorAnswered + elapsedMs) / (priorAnswered + 1));

      await tx
        .insert(questionStats)
        .values({
          questionId,
          correct: result.outcome === "correct" ? 1 : 0,
          wrong: result.outcome === "wrong" ? 1 : 0,
          avgAnswerMs: elapsedMs,
        })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            correct: sql`${questionStats.correct} + ${result.outcome === "correct" ? 1 : 0}`,
            wrong: sql`${questionStats.wrong} + ${result.outcome === "wrong" ? 1 : 0}`,
            avgAnswerMs: newAvg,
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
      await tx
        .insert(questionStats)
        .values({ questionId, passed: 1 })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            passed: sql`${questionStats.passed} + 1`,
            updatedAt: new Date(),
          },
        });
    }
  });

  return NextResponse.json({ outcome: result.outcome });
}
