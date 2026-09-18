/**
 * Bir harfe verilen cevabın (ya da pasın) sunucudaki tek giriş noktası.
 * Route'tan ayrıldı çünkü `auth()` düz testte çağrılamıyor; kimlik doğrulama
 * route'ta kalıyor, buraya doğrulanmış `userId` geliyor.
 *
 * DEĞİŞMEZ: question_stats ve rejected_answers sayaçları yalnızca game_answers
 * satırı GERÇEKTEN değiştiğinde artar. Karar "oku, sonra yaz" ile verilmez
 * (iki istek aynı eski durumu okuyup ikisi de yazar); kararı yazmanın kendisi
 * verir: koşullu `UPDATE ... WHERE outcome IN (...) RETURNING` satır
 * döndürmediyse başka bir istek bizden önce çözmüştür ve hiçbir sayaç artmaz.
 * (game_answers satırları oyun başında önceden eklendiği için burada INSERT ...
 * ON CONFLICT DO NOTHING yerine aynı ilkenin UPDATE karşılığı kullanılır.)
 */
import { and, eq, inArray, sql } from "drizzle-orm";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionStats,
  rejectedAnswers,
} from "../db/schema";
import {
  matchAnswer,
  OPEN_OUTCOMES,
  resolveOutcome,
  type GameAnswerOutcome,
} from "./answer";
import { db } from "./db";

export type RecordAnswerInput = {
  /** Auth'tan gelen, doğrulanmış kullanıcı. */
  userId: string;
  sessionId: number;
  questionId: number;
  /** Ham cevap; boş ya da yalnızca boşluk pas demektir. */
  answer: string | undefined;
  /** İstemci açıkça pas istedi (boş cevap göndermeden). */
  explicitPass: boolean;
};

export type RecordAnswerResult =
  | { status: "ok"; outcome: GameAnswerOutcome }
  | { status: "not_found" }
  | { status: "forbidden" };

export async function recordAnswer(input: RecordAnswerInput): Promise<RecordAnswerResult> {
  const { sessionId, questionId } = input;

  const submitted = input.answer?.trim() ?? "";
  const isPass = submitted.length === 0 || input.explicitPass;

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

  if (!current) return { status: "not_found" };

  // Oturum sahipliği: sessionId tahmin edilebilir bir sayı, sahibini
  // doğrulamazsak herkes başkasının oyununa cevap yazabilir.
  if (current.sessionUserId !== input.userId) return { status: "forbidden" };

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

  // Hızlı yol: satır zaten terminalse yazmaya çalışmaya gerek yok. Bu okuma
  // bayat olabilir — asıl koruma aşağıdaki koşullu UPDATE'tir.
  if (!result.allowed) return { status: "ok", outcome: result.outcome };

  const referenceTime = current.answeredAt ?? current.sessionStartedAt;
  const elapsedMs = Date.now() - referenceTime.getTime();

  const values = {
    submittedAnswer: submitted || null,
    outcome: result.outcome,
    answeredAt: new Date(),
    elapsedMs,
  };

  const outcome = await db.transaction(async (tx) => {
    // Pas yalnızca hiç dokunulmamış bir satırdan "yeni" sayılır: ikinci turda
    // aynı harfi yeniden pas geçmek (ya da çift dokunuş) passed'ı şişirmez.
    // Cevap ise her açık durumdan (unanswered/passed) terminale geçer.
    const claimFrom = isPass ? (["unanswered"] as const) : OPEN_OUTCOMES;

    const claimed = await tx
      .update(gameAnswers)
      .set(values)
      .where(and(eq(gameAnswers.id, current.id), inArray(gameAnswers.outcome, [...claimFrom])))
      .returning({ id: gameAnswers.id });

    if (claimed.length === 0) {
      // Kaybettik: satırı başka bir istek bizden önce çözdü. Sayaç yok.
      if (isPass) {
        // Zaten pas geçilmiş bir harfin yeniden pas geçilmesi: satır eskisi
        // gibi güncellenir (answered_at, sonraki cevabın elapsed_ms
        // referansıdır) ama passed tekrar sayılmaz.
        const refreshed = await tx
          .update(gameAnswers)
          .set(values)
          .where(and(eq(gameAnswers.id, current.id), eq(gameAnswers.outcome, "passed")))
          .returning({ id: gameAnswers.id });
        if (refreshed.length > 0) return "passed" as const;
      }

      // Yanıt, bizim hesapladığımızı değil gerçekten saklanan durumu bildirir.
      const [stored] = await tx
        .select({ outcome: gameAnswers.outcome })
        .from(gameAnswers)
        .where(eq(gameAnswers.id, current.id));
      return stored.outcome;
    }

    // Buradan sonrası SADECE satırı biz değiştirdiysek çalışır.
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

    return result.outcome;
  });

  return { status: "ok", outcome };
}
