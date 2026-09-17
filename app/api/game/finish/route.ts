import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../../auth";
import { acceptedAnswers, gameAnswers, gameSessions, questions } from "../../../../db/schema";
import { compareByAlphabet } from "../../../../lib/alphabet";
import { db } from "../../../../lib/db";
import { summarizeSession } from "../../../../lib/session";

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

  // Postgres satır sırasını garanti etmez; cevap anahtarı Türkçe alfabe
  // sırasında görünmeli.
  rows.sort((a, b) => compareByAlphabet(a.letter, b.letter));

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

  const answersByQuestion = new Map<number, typeof answers>();
  for (const a of answers) {
    const list = answersByQuestion.get(a.questionId) ?? [];
    list.push(a);
    answersByQuestion.set(a.questionId, list);
  }

  const answerKey = rows.map((r) => {
    const list = (answersByQuestion.get(r.questionId) ?? [])
      .slice()
      .sort((a, b) => Number(b.isCanonical) - Number(a.isCanonical));

    return {
      letter: r.letter,
      questionId: r.questionId,
      clue: r.clue,
      outcome: r.outcome,
      submittedAnswer: r.submittedAnswer,
      acceptedAnswers: list.map((a) => a.answerText),
    };
  });

  return NextResponse.json({
    sessionId,
    ...summary,
    durationSeconds,
    answerKey,
  });
}
