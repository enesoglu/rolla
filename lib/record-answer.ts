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
 *
 * `shown`, sorunun bu oturumda İLK kez sonuçlandığı anda — cevap, yanlış ya da
 * pas — artar; oyun kurulurken değil (bkz. lib/create-game.ts). "İlk" bilgisi
 * de aynı korumalı yazmadan gelir: satır `unanswered`dan alındıysa ilk, `passed`
 * dan alındıysa (pas → sonra cevap) değil. Hiç ulaşılmayan harf saymaz.
 */
import { and, eq, sql } from "drizzle-orm";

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
import { ownsSession } from "./create-game";
import { db } from "./db";

/**
 * Bu cevabın, önceki dokunuştan (önceki pas ya da oturum başlangıcı) beri geçen
 * süresi, ms — TAMAMEN veritabanı saatiyle: `now()` ile satırdaki/oturumdaki
 * zaman damgaları aynı saatten gelir. Eskiden answered_at uygulamanın
 * `new Date()`iyle yazılıyor, süre `Date.now()` − (DB'nin now()'ıyla yazılmış
 * started_at) olarak hesaplanıyordu: iki saat aynı çıkarmada buluşuyordu.
 * Üretimde ikisi aynı makinede olduğu için zararsızdı, ama DB ayrı bir hosta
 * taşınırsa avg_answer_ms sessizce çöp üretirdi.
 *
 * greatest(0, ...): DB saati geri sarsa bile (NTP düzeltmesi) süre negatif
 * olamaz; çöp bir negatif değer avg_answer_ms'i zehirlerdi.
 *
 * UPDATE'in SET listesinde sütun başvuruları ESKİ satır değerini görür, yani
 * answered_at burada bu güncellemenin yazdığı değil, önceki dokunuştur.
 */
const ELAPSED_SINCE_PREVIOUS_TOUCH_MS = sql<number>`greatest(0, round(extract(epoch from (now() - coalesce(${gameAnswers.answeredAt}, (select ${gameSessions.startedAt} from ${gameSessions} where ${gameSessions.id} = ${gameAnswers.sessionId})))) * 1000))::int`;

/**
 * "Anında pas" eşiği (ms): bir harfe ilk dokunuşta bu süreden kısa sürede pas
 * geçilirse oyuncu ipucunu hiç okumadı sayılır. `question_stats.instant_pass`
 * bundan beslenir ve triyajın "yüksek anında pas oranı" kuralı onu okur
 * (lib/moderation-thresholds.ts). Sezgisel bir eşik: bir cümlelik ipucunu
 * okuyup düşünmek 2 sn'den uzun sürer.
 */
export const INSTANT_PASS_MS = 2_000;

export type RecordAnswerInput = {
  /** Auth'tan gelen, doğrulanmış kullanıcı; misafirde null. */
  userId: string | null;
  /** Misafirin anahtar özeti (lib/guest.ts); giriş yapmış oyuncuda yok. */
  guestKeyHash?: string | null;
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
  | { status: "forbidden" }
  /** The session was finished already: its answer key is out, no answer is taken. */
  | { status: "finished" };

export async function recordAnswer(input: RecordAnswerInput): Promise<RecordAnswerResult> {
  const { sessionId, questionId } = input;

  const submitted = input.answer?.trim() ?? "";
  const isPass = submitted.length === 0 || input.explicitPass;

  const [current] = await db
    .select({
      id: gameAnswers.id,
      outcome: gameAnswers.outcome,
      sessionUserId: gameSessions.userId,
      sessionGuestKeyHash: gameSessions.guestKeyHash,
      sessionEndedAt: gameSessions.endedAt,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(and(eq(gameAnswers.sessionId, sessionId), eq(gameAnswers.questionId, questionId)))
    .limit(1);

  if (!current) return { status: "not_found" };

  // Oturum sahipliği: sessionId tahmin edilebilir bir sayı, sahibini
  // doğrulamazsak herkes başkasının oyununa cevap yazabilir.
  const owner = { userId: input.userId, guestKeyHash: input.guestKeyHash ?? null };
  const session = { userId: current.sessionUserId, guestKeyHash: current.sessionGuestKeyHash };
  if (!ownsSession(owner, session)) return { status: "forbidden" };

  // Oyun bitti: bitirme cevap anahtarını döndürdü, sonrası yok. Bu kontrol
  // olmadan bitir → anahtarı oku → cevapla diyen bir istemci her soruyu doğru
  // saydırır (sayaçlar ve kişisel skor şişer). Sahiplikten SONRA: yabancı hâlâ
  // 403 görür.
  if (current.sessionEndedAt !== null) return { status: "finished" };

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

  // answered_at ve süre AYNI saatten (veritabanı): bkz. ELAPSED_SINCE_PREVIOUS_TOUCH_MS.
  const values = {
    submittedAnswer: submitted || null,
    outcome: result.outcome,
    answeredAt: sql`now()`,
    elapsedMs: ELAPSED_SINCE_PREVIOUS_TOUCH_MS,
  };

  const outcome = await db.transaction(async (tx) => {
    // Satırı durum durum, sırayla almayı dene; hangisinden alabildiğimiz "ilk
    // sonuçlanma mı?" sorusunun cevabı (UPDATE ... RETURNING eski değeri
    // döndüremez). "unanswered" hep ilk denenir. Pas yalnızca hiç dokunulmamış
    // bir satırdan "yeni" sayılır: ikinci turda aynı harfi yeniden pas geçmek
    // (ya da çift dokunuş) passed'ı şişirmez. Cevap ise her açık durumdan
    // (unanswered/passed) terminale geçer.
    const claimOrder: readonly GameAnswerOutcome[] = isPass
      ? ["unanswered"]
      : ["unanswered", ...OPEN_OUTCOMES.filter((state) => state !== "unanswered")];

    let claimedFrom: GameAnswerOutcome | null = null;
    // Veritabanının hesapladığı süre; avg_answer_ms bundan beslenir.
    let elapsedMs = 0;
    for (const from of claimOrder) {
      const claimed = await tx
        .update(gameAnswers)
        .set(values)
        .where(and(eq(gameAnswers.id, current.id), eq(gameAnswers.outcome, from)))
        .returning({ id: gameAnswers.id, elapsedMs: gameAnswers.elapsedMs });
      if (claimed.length > 0) {
        claimedFrom = from;
        elapsedMs = claimed[0].elapsedMs ?? 0;
        break;
      }
    }

    if (claimedFrom === null) {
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

    // Buradan sonrası SADECE satırı biz değiştirdiysek çalışır. Soru bu
    // oturumda hiç dokunulmamışken çözüldüyse ilk kez sonuçlanmıştır; pas →
    // sonra cevap gibi ikinci sonuçlanmada shown tekrar artmaz.
    const shownDelta = claimedFrom === "unanswered" ? 1 : 0;

    if (result.outcome === "correct" || result.outcome === "wrong") {
      await tx
        .insert(questionStats)
        .values({
          questionId,
          shown: shownDelta,
          correct: result.outcome === "correct" ? 1 : 0,
          wrong: result.outcome === "wrong" ? 1 : 0,
          avgAnswerMs: elapsedMs,
        })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            shown: sql`${questionStats.shown} + ${shownDelta}`,
            correct: sql`${questionStats.correct} + ${result.outcome === "correct" ? 1 : 0}`,
            wrong: sql`${questionStats.wrong} + ${result.outcome === "wrong" ? 1 : 0}`,
            // Ortalama, satırın KENDİ değerlerinden SQL'de hesaplanır: SET
            // ifadesi güncelleme öncesi satırı görür ve yazma satır kilidinin
            // altında bittiği için eşzamanlı iki cevap birbirinin örneklemini
            // ezemez. JS'te okuyup yazmak (eski hâl) iki işlemin aynı eski
            // satırı okumasına, ikincinin ortalamayı kendi hesabıyla üstüne
            // yazmasına açıktı. coalesce: yalnız pas almış satırda ortalama
            // null'dır ve orada correct + wrong zaten 0'dır.
            avgAnswerMs: sql`(round((coalesce(${questionStats.avgAnswerMs}, 0) * (${questionStats.correct} + ${questionStats.wrong}) + ${elapsedMs})::numeric / (${questionStats.correct} + ${questionStats.wrong} + 1)))::int`,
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
      // Anında pas: harfe ilk dokunuşta eşiğin altında pas geçildiyse ipucu
      // okunmadı sayılır. İkinci tur pas (refresh yolu) buraya hiç gelmez.
      const instantPassDelta =
        claimedFrom === "unanswered" && elapsedMs <= INSTANT_PASS_MS ? 1 : 0;
      await tx
        .insert(questionStats)
        .values({ questionId, passed: 1, shown: shownDelta, instantPass: instantPassDelta })
        .onConflictDoUpdate({
          target: questionStats.questionId,
          set: {
            shown: sql`${questionStats.shown} + ${shownDelta}`,
            passed: sql`${questionStats.passed} + 1`,
            instantPass: sql`${questionStats.instantPass} + ${instantPassDelta}`,
            updatedAt: new Date(),
          },
        });
    }

    return result.outcome;
  });

  return { status: "ok", outcome };
}
