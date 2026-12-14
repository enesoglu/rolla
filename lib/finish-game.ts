/**
 * Oturumu kapatır: sonuçları game_sessions'a yazar ve cevap anahtarını döner.
 * Route'tan ayrıldı çünkü `auth()` düz testte çağrılamıyor; kimlik doğrulama
 * route'ta kalıyor, buraya doğrulanmış `userId` geliyor.
 *
 * Bu fonksiyon question_stats'a DOKUNMAZ: oyunu bitirmek hiçbir soruyu
 * "gösterilmiş" yapmaz (bkz. lib/record-answer.ts, shown).
 */
import { eq, inArray, sql } from "drizzle-orm";

import { acceptedAnswers, gameAnswers, gameSessions, questions } from "../db/schema";
import { ALPHABETS } from "./alphabet";
import { ownsSession } from "./create-game";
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

  // Cevap anahtarını döndüren uç bu — sahiplik doğrulanmazsa biri sıradaki
  // oturum numarasını deneyerek başkasının sorularının cevaplarını okuyabilir.
  const owner = { userId: input.userId, guestKeyHash: input.guestKeyHash ?? null };
  if (!ownsSession(owner, session)) return { status: "forbidden" };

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

  // ended_at ve süre TEK saatten (veritabanı), aynı UPDATE içinde: `now()` ile
  // started_at aynı saatten gelir. Eskiden ended_at uygulamanın `new Date()`i,
  // started_at veritabanının now()'ıydı; iki saat aynı çıkarmada buluşuyordu.
  // Üretimde ikisi aynı makinede olduğu için zararsızdı, DB ayrı bir hosta
  // taşınırsa (ya da yerel Docker'ın ~1 sn kayan saatinde) süre sessizce bozulurdu,
  // hatta negatif ya da -0 çıkabilirdi. greatest(0, ...): DB saati geri sarsa bile
  // süre negatif olamaz. Dönen değer, saklananın kendisi.
  const [ended] = await db
    .update(gameSessions)
    .set({
      endedAt: sql`now()`,
      durationSeconds: sql<number>`greatest(0, round(extract(epoch from (now() - ${gameSessions.startedAt}))))::int`,
      correctCount: summary.correctCount,
      wrongCount: summary.wrongCount,
      passCount: summary.passCount,
    })
    .where(eq(gameSessions.id, sessionId))
    .returning({ durationSeconds: gameSessions.durationSeconds });
  const durationSeconds = ended.durationSeconds ?? 0;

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

  const answerKey = buildAnswerKey(rows, answers, ALPHABETS[session.locale]);

  return {
    status: "ok",
    result: { sessionId, ...summary, durationSeconds, answerKey },
  };
}
