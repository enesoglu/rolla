/**
 * Oturumu kapatır: sonuçları game_sessions'a yazar ve cevap anahtarını döner.
 * Route'tan ayrıldı çünkü `auth()` düz testte çağrılamıyor; kimlik doğrulama
 * route'ta kalıyor, buraya doğrulanmış `userId` geliyor.
 *
 * Bu fonksiyon question_stats'a DOKUNMAZ: oyunu bitirmek hiçbir soruyu
 * "gösterilmiş" yapmaz (bkz. lib/record-answer.ts, shown).
 */
import { eq, inArray } from "drizzle-orm";

import { acceptedAnswers, gameAnswers, gameSessions, questions } from "../db/schema";
import { db } from "./db";
import {
  buildAnswerKey,
  summarizeSession,
  type AnswerKeyItem,
  type SessionSummary,
} from "./session";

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
  userId: string;
  sessionId: number;
}): Promise<FinishGameResult> {
  const { sessionId } = input;

  const [session] = await db
    .select({ startedAt: gameSessions.startedAt, userId: gameSessions.userId })
    .from(gameSessions)
    .where(eq(gameSessions.id, sessionId))
    .limit(1);

  if (!session) return { status: "not_found" };

  // Cevap anahtarını döndüren uç bu — sahiplik doğrulanmazsa biri sıradaki
  // oturum numarasını deneyerek başkasının sorularının cevaplarını okuyabilir.
  if (session.userId !== input.userId) return { status: "forbidden" };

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

  return {
    status: "ok",
    result: { sessionId, ...summary, durationSeconds, answerKey },
  };
}
