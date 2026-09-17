import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../../auth";
import { acceptedAnswers, gameAnswers, gameSessions, questions } from "../../../../db/schema";
import { db } from "../../../../lib/db";
import { buildAnswerKey, summarizeSession } from "../../../../lib/session";

type FinishRequestBody = {
  sessionId?: number;
};

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  const body = (await request.json()) as FinishRequestBody;
  const { sessionId } = body;

  if (!sessionId) {
    return NextResponse.json({ error: "sessionId zorunlu" }, { status: 400 });
  }

  const [session] = await db
    .select({ startedAt: gameSessions.startedAt, userId: gameSessions.userId })
    .from(gameSessions)
    .where(eq(gameSessions.id, sessionId))
    .limit(1);

  if (!session) {
    return NextResponse.json({ error: "oturum bulunamadı" }, { status: 404 });
  }

  // Cevap anahtarını döndüren uç bu — sahiplik doğrulanmazsa biri sıradaki
  // oturum numarasını deneyerek başkasının sorularının cevaplarını okuyabilir.
  if (session.userId !== authSession.user.id) {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
  }

  const rows = await db
    .select({
      outcome: gameAnswers.outcome,
      letter: gameAnswers.letter,
      questionId: gameAnswers.questionId,
      submittedAnswer: gameAnswers.submittedAnswer,
      clue: questions.clue,
    })
    .from(gameAnswers)
    .innerJoin(questions, eq(gameAnswers.questionId, questions.id))
    .where(eq(gameAnswers.sessionId, sessionId));

  const summary = summarizeSession(rows);

  const endedAt = new Date();
  const durationSeconds = Math.round((endedAt.getTime() - session.startedAt.getTime()) / 1000);

  await db
    .update(gameSessions)
    .set({
      endedAt,
      durationSeconds,
      correctCount: summary.correctCount,
      wrongCount: summary.wrongCount,
      passCount: summary.passCount,
    })
    .where(eq(gameSessions.id, sessionId));

  const questionIds = rows.map((r) => r.questionId);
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

  const answerKey = buildAnswerKey(rows, answers);

  return NextResponse.json({
    sessionId,
    ...summary,
    durationSeconds,
    answerKey,
  });
}
