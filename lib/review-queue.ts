/**
 * "Sözlük kontrolü" modunun sunucu tarafı (Katman 3, moderasyon kuralları): hangi
 * soru üyenin karşısına çıkar, ve verilen hüküm ne yapar.
 *
 * Kuyruk tarafı (GET) üyeye asla havuzu devretmez: yalnız kendi BİTMİŞ
 * oyunundan, yayındaki, henüz hükmetmediği sorular gelir — cevap orada
 * zaten görüldüğü için hiçbir şey spoiler olmaz ve havuzda gezinip toplu
 * hüküm yağdırmak mümkün değildir (şikâyet uç noktasıyla aynı ilke). En az
 * canlı hükümlü soru önce gelir: konsensüse en yakın sorular tamamlanır.
 *
 * Hüküm tarafı (POST) aynı fikri tek satırda taşır: aynı hüküm ikinci kez
 * hiçbir şeyi değiştirmez, fikir değişikliği satırı günceller (unique
 * (question_id, user_id)). Konsensüs — en az `minBrokenVerdicts` canlı
 * "hatalı" ve "sağlam"ın `brokenOverSound` katı fazlası — TEK işlemde,
 * soru satırı kilitliyken uygulanır (bkz. lib/resolve-report.ts): aynı anda
 * hüküm veren iki üye tek revizyon üretir, ikincisi kilidi bekleyip sorunun
 * çoktan `quarantined` olduğunu görür. Sayılar
 * lib/moderation-thresholds.ts'tedir; "canlı" hüküm = geri alınmamış VE
 * katkısı geri alınmamış üyeden (katkı geri alınınca inceleme de geçersiz olur).
 */
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";

import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionRevisions,
  questionReviews,
  questions,
  users,
} from "../db/schema";
import { compareByAlphabet } from "./alphabet";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";
import {
  isConsensusMet,
  REVIEW_CONSENSUS,
  type ReviewConsensusThresholds,
} from "./moderation-thresholds";

/** Üyenin soruya verebileceği üç hüküm; "unsure" cezasızdır. */
export type Verdict = "sound" | "broken" | "unsure";

export type ReviewQuestion = {
  questionId: number;
  letter: string;
  clue: string;
  /** Kanonik cevap, üyenin plakalarda göreceği yazım. */
  answer: string | null;
};

/** Canlı hüküm: geri alınmamış VE katkısı geri alınmamış üyeden. */
function isLiveReview() {
  return and(isNull(questionReviews.revertedAt), isNull(users.contributionsRevokedAt));
}

/** Canlı hüküm sayısı, soru başına: kuyruğun sırası bunu okur. */
async function liveVerdictCountsByQuestion(): Promise<Map<number, number>> {
  const rows = await db
    .select({ questionId: questionReviews.questionId, count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(isLiveReview())
    .groupBy(questionReviews.questionId);

  return new Map(rows.map((row) => [row.questionId, row.count]));
}

/**
 * Soru üyenin kendi BİTMİŞ oyununda yer aldı mı? (session_id, userId) sahipli
 * oturumla birleştirilen `game_answers` satırı hem sahipliği hem oynamayı tek
 * adımta doğrular; `ended_at` bitmiş oyunu ayırır.
 */
function playedInFinishedGame(userId: string) {
  return db
    .select({ one: sql`1` })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(
      and(
        eq(gameAnswers.questionId, questions.id),
        eq(gameSessions.userId, userId),
        isNotNull(gameSessions.endedAt),
      ),
    );
}

/** Üye bu soruya daha önce hüküm verdi mi? (Geri alınmış hüküm de hükümdür.) */
function alreadyJudgedBy(userId: string) {
  return db
    .select({ one: sql`1` })
    .from(questionReviews)
    .where(and(eq(questionReviews.questionId, questions.id), eq(questionReviews.userId, userId)));
}

/**
 * Üyenin karşısına çıkacak tek soru: yayında, kendi bitmiş oyunundan, henüz
 * hükmetmediği; canlı hükümü en az olan. Eşitlikte Türkçe alfabe sırası,
 * sonra id — sıra kararlı olsun diye (JS'in varsayılan sıralaması Türkçe için
 * yanlıştır, bkz. lib/alphabet.ts). Adaylar ve canlı sayılar ayrı sorgularda
 * gelir, JavaScript'te birleşir (lib/moderation-triage.ts ile aynı yol): sıra
 * anlık bir resim ister, satır kilidi gerekmez.
 */
export async function pickReviewQuestion(userId: string): Promise<ReviewQuestion | null> {
  const candidates = await db
    .select({
      questionId: questions.id,
      letter: questions.letter,
      clue: questions.clue,
    })
    .from(questions)
    .where(
      and(
        eq(questions.status, "active"),
        exists(playedInFinishedGame(userId)),
        notExists(alreadyJudgedBy(userId)),
      ),
    );

  if (candidates.length === 0) return null;

  const liveVerdicts = await liveVerdictCountsByQuestion();
  candidates.sort(
    (a, b) =>
      (liveVerdicts.get(a.questionId) ?? 0) - (liveVerdicts.get(b.questionId) ?? 0) ||
      compareByAlphabet(a.letter, b.letter) ||
      a.questionId - b.questionId,
  );

  const chosen = candidates[0];

  // Kanonik cevap: üye cevabın "doğru" yazımını görür; yoksa ilk kabul edilen.
  const [answer] = await db
    .select({ answerText: acceptedAnswers.answerText })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, chosen.questionId))
    .orderBy(desc(acceptedAnswers.isCanonical), asc(acceptedAnswers.id))
    .limit(1);

  return {
    questionId: chosen.questionId,
    letter: chosen.letter,
    clue: chosen.clue,
    answer: answer?.answerText ?? null,
  };
}

/**
 * Üyenin bugün verdiği hüküm sayısı ("Bugün 12 soruya baktın"). "Bugün"
 * İstanbul günüdür — sunucu UTC'de koşabilir; saat referansı her zaman
 * veritabanının `now()`'ı (uygulama saatinin değil).
 */
export async function countJudgedToday(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .where(
      and(
        eq(questionReviews.userId, userId),
        sql`(${questionReviews.createdAt} at time zone 'Europe/Istanbul')::date
            = (now() at time zone 'Europe/Istanbul')::date`,
      ),
    );
  return row?.count ?? 0;
}

/**
 * GET'in seçtiği sorunun POST'ta da aynı kapıdan geçmesi: soru yayında VE
 * üyenin kendi bitmiş oyununda olmalı. POST'ta "henüz hükmetmediği" aranmaz:
 * aynı hüküm ikinci kez hiçbir şeyi değiştirmez, fikir değişikliği satırı
 * günceller — kapı oynanmışlığa, hüküm defterine değil.
 */
export async function canReviewQuestion(userId: string, questionId: number): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(questions)
    .where(
      and(
        eq(questions.id, questionId),
        eq(questions.status, "active"),
        exists(playedInFinishedGame(userId)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Canlı hükümlerin hüküm başına dökümü; eksik hükümler sıfırdır. */
async function liveVerdictCounts(executor: DbExecutor, questionId: number) {
  const rows = await executor
    .select({ verdict: questionReviews.verdict, count: sql<number>`count(*)::int` })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(
      and(
        eq(questionReviews.questionId, questionId),
        isNull(questionReviews.revertedAt),
        isNull(users.contributionsRevokedAt),
      ),
    )
    .groupBy(questionReviews.verdict);

  const counts: Record<Verdict, number> = { sound: 0, broken: 0, unsure: 0 };
  for (const row of rows) counts[row.verdict] = row.count;
  return counts;
}

export type LiveVerdictTally = { broken: number; sound: number };

/**
 * Canlı "hatalı" ve "sağlam" hükümlerin soru başına dökümü — moderatörün
 * şüpheli listesi için (lib/moderation-triage.ts). "Canlı" tanımı burada tek
 * yerde durur; liste de konsensüs de aynı sayıma baksın. Sağlam sayısı da
 * gerekir: "konsensüsün altında"yı söylemek, konsensüs kuralını bilmek demek.
 */
export async function liveVerdictTallies(): Promise<Map<number, LiveVerdictTally>> {
  const rows = await db
    .select({
      questionId: questionReviews.questionId,
      verdict: questionReviews.verdict,
      count: sql<number>`count(*)::int`,
    })
    .from(questionReviews)
    .innerJoin(users, eq(users.id, questionReviews.userId))
    .where(
      and(
        // Kuralın okuduğu iki hüküm: "hatalı" ve "sağlam". unsure sayılmaz.
        inArray(questionReviews.verdict, ["broken", "sound"]),
        isNull(questionReviews.revertedAt),
        isNull(users.contributionsRevokedAt),
      ),
    )
    .groupBy(questionReviews.questionId, questionReviews.verdict);

  const tallies = new Map<number, LiveVerdictTally>();
  for (const row of rows) {
    const tally = tallies.get(row.questionId) ?? { broken: 0, sound: 0 };
    if (row.verdict === "broken") tally.broken = row.count;
    if (row.verdict === "sound") tally.sound = row.count;
    tallies.set(row.questionId, tally);
  }
  return tallies;
}

export type RecordReviewResult =
  /** Hüküm yazıldı; konsensüs yok. */
  | { status: "recorded" }
  /** Hüküm yazıldı ve bu hüküm konsensüsü doldurdu: soru karantinaya girdi. */
  | { status: "quarantined"; revisionId: number }
  /** Kapı geçti ama satır kilidi alınırken soru yok oldu. */
  | { status: "question_gone" }
  /**
   * Kapı geçti, bekledi, kilidi alınca soru artık yayında değildi (bir
   * moderatör ya da başka bir konsensüs çekti). Hiçbir şey yazılmadı;
   * uç nokta 403 verir.
   */
  | { status: "question_not_active" }
  /**
   * Kapı geçti, bekledi, kilidi alınca üyenin katkıları geri alınmıştı.
   * Hiçbir şey yazılmadı; uç nokta 403 verir.
   */
  | { status: "member_revoked" };

/**
 * Bir hükmün kaydı VE konsensüsün uygulanışı, tek işlemde.
 *
 * KİLİT SIRASI, başka hiçbir sırayla değil: önce soru satırı
 * (`for no key update`, lib/resolve-report.ts ile aynı stil), sonra üyenin
 * `users` satırı (`for share`). Bu sıra iki iş için: aynı anda dolan iki
 * hüküm kuyruğa girer, ilki karantinaya alır, ikincisi kilidi bıraktıktan
 * sonra durumun `quarantined` olduğunu görür ve TEK revizyon kalır; ve
 * `for share`, üye satırını okumakla hükmü yazmak arasındaki boşluğu kapatar
 * — işlem açıkken bir geri alma O satıra yazamaz, geri alma ölse işlemden
 * sonra işler. Üye paneli (katkı geri alma) aynı sırayı izlemeli: soru
 * satırını kilitleyen her kod önce soruyu kilitler, sıralar kesişmez, kilit
 * takası (deadlock) çıkmaz.
 *
 * Kilitler alındıktan SONRA, hiçbir yazmadan önce iki kapı yinelenir: soru
 * hâlâ yayında olmalı VE üyenin katkıları hâlâ yerinde olmalı. Uç noktadaki
 * ön-okumalar bu bekleyiş sırasında bayatlayabilir — bir moderatör soruyu
 * çekebilir, bir yönetici üyeyi geri alabilir; karar kilit altındaki
 * okumadır. Aynı hüküm ikinci kez de HİÇ yazmaz: satır kilit altında
 * okunur, hüküm aynıysa ne güncelleme yapılır ne konsensüs yürütülür —
 * yoksa bir yeniden deneme, bir yöneticinin geri getirdiği bir soruyu hiç değişmemiş
 * bir hükümle ikinci kez karantinaya sokabilirdi.
 */
export async function recordReview(input: {
  userId: string;
  questionId: number;
  verdict: Verdict;
  consensus?: Readonly<ReviewConsensusThresholds>;
}): Promise<RecordReviewResult> {
  const { userId, questionId, verdict } = input;
  const consensus = input.consensus ?? REVIEW_CONSENSUS;

  return db.transaction(async (tx) => {
    // Kilit 1/2: soru satırı.
    const [question] = await tx
      .select({ status: questions.status })
      .from(questions)
      .where(eq(questions.id, questionId))
      .for("no key update");
    if (!question) return { status: "question_gone" };

    // Kilit 2/2: üye satırı. `for share` geri almayla SERİLEŞİR: işlem
    // açıkken üye satırına geri alma yazamaz, bu okuma ile hüküm yazısı
    // arasındaki boşluğa bir `contributions_revoked_at` giremez.
    const [reviewer] = await tx
      .select({ revokedAt: users.contributionsRevokedAt })
      .from(users)
      .where(eq(users.id, userId))
      .for("share");
    if (!reviewer || reviewer.revokedAt !== null) return { status: "member_revoked" };
    if (question.status !== "active") return { status: "question_not_active" };

    // Aynı hüküm ikinci kez: satır olduğu gibi kalır, konsensüs yürütülmez.
    // Fikir değişikliği satırı günceller, yeni satır doğurmaz (unique
    // (question_id, user_id)); created_at korunur.
    const [existing] = await tx
      .select({ verdict: questionReviews.verdict })
      .from(questionReviews)
      .where(and(eq(questionReviews.questionId, questionId), eq(questionReviews.userId, userId)));
    if (existing?.verdict === verdict) return { status: "recorded" };

    await tx
      .insert(questionReviews)
      .values({ questionId, userId, verdict })
      .onConflictDoUpdate({
        target: [questionReviews.questionId, questionReviews.userId],
        set: { verdict },
      });

    const live = await liveVerdictCounts(tx, questionId);

    // unsure hiçbir tarafta sayılmaz. Kural tek yerde: isConsensusMet.
    if (!isConsensusMet(live.broken, live.sound, consensus)) {
      return { status: "recorded" };
    }

    await tx.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));

    const [revision] = await tx
      .insert(questionRevisions)
      .values({
        questionId,
        type: "status_changed",
        before: { status: question.status },
        after: { status: "quarantined" },
        // Sebep sayıları adlar: hangi hükümle çekildiği geriye izlenebilsin.
        reason: `Üye konsensüsü: ${live.broken} hatalı, ${live.sound} sağlam hüküm.`,
        // appliedByUserId bilinçli null: konsensüs otomatik uyguladı.
      })
      .returning({ id: questionRevisions.id });

    return { status: "quarantined", revisionId: revision.id };
  });
}
