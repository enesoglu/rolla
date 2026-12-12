/**
 * Pilot öncesi eldeki oyun verisini sıfırlayan tek işlev. Bugüne kadarki her
 * satır geliştirme gürültüsüdür: pilotun değeri temiz sinyalden gelir ve o
 * sinyal bu verilerin içinde boğulur.
 *
 * NE GİDER: oyun oturumları ve cevapları, şikâyetler, oyun sonu incelemeleri,
 * revizyon defteri, oynanış sayaçları, reddedilen cevap sayaçları ve
 * moderatör/konsensüs kaynaklı kabul cevapları. Kullanıcıların güven skoru
 * 0.5'e, dört sayaçları 0'a iner, contributions_revoked_at temizlenir.
 * Karantinaya alınmış sorular active'e döner.
 *
 * NE KALIR: kullanıcılar, roller, hesaplar ve oturum açma kayıtları; sorular
 * ve tohum (origin 'seed') kabul cevapları. retired ve draft sorular silinmez
 * — onlara elle karar verilecek, bu yüzden listelenir. clue veya difficulty
 * değeri canlı bir revizyonla değiştirilmiş sorular da listelenir: revizyonu
 * silmek eski değerin SON kaydını da götürür, değer önce görülmeli.
 *
 * İşlev kendisine verilen transaction İÇİNDE çalışır; ya hepsi ya hiçbiri.
 * Parametre gerçek bir transaction tutamacı olmak zorunda (PilotResetTx):
 * paylaşılan havuz (lib/db) bu tipi karşılamaz, yanlışlıkla
 * resetPilotState(db) yazmak derleme hatasıdır — havuz üzerinde kilit
 * deyimi çalışmaz ve yarım sıfırlama kalır.
 *
 * Kuru çalışma aynı işlevi çağırıp transaction'ı geri sarar (bkz.
 * db/reset-pilot-cli.ts). Böylece kuru çalışmanın sayıları uygulanan
 * sayıların ta kendisidir; ayrı bir "öngörü" kodu zamanla gerçekte kayar.
 * Sayılar `.returning()` ile alınır: ödenen satır sayısıdır, tahmin değil.
 * Bu yüzden tablo başına biraz bellek tutulur — bu komut pilot öncesi bir
 * kez çalışır, ölçek umursanmaz.
 */
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import type { DbExecutor } from "../lib/db-executor";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionReports,
  questionRevisions,
  questionReviews,
  questionStats,
  questions,
  rejectedAnswers,
  users,
} from "./schema";

/**
 * resetPilotState'in kabul ettiği tek şey: gerçek bir transaction tutamacı.
 * rollback() yalnız db.transaction'ın callback'ine verilen tutamacında var;
 * paylaşılan havuzda yok. Bu yüzden resetPilotState(db) derlenmez.
 */
export type PilotResetTx = DbExecutor & { rollback(): never };

/** Silinecek tablolar ve gidecek satır sayıları. */
export type PilotResetDeletes = {
  questionReviews: number;
  questionReports: number;
  questionRevisions: number;
  gameAnswers: number;
  gameSessions: number;
  rejectedAnswers: number;
  questionStats: number;
  /** Yalnız origin'i 'moderator' veya 'consensus' olan satırlar. */
  acceptedAnswers: number;
};

/** Elle karar isteyen soru: komut satırında id, harf ve ipucuyla listelenir. */
export type QuestionForManualDecision = {
  id: number;
  letter: string;
  clue: string;
};

/**
 * clue/difficulty değişikliği canlı (geri alınmamış) revizyonla yapılmış
 * soru. `edits` o sorunun kaydı silinmek üzere olan değişikliklerinin
 * kendisidir: before/after değerleri revizyon satırından aynen taşınır.
 */
export type LiveEditedQuestion = QuestionForManualDecision & {
  edits: {
    type: "clue_edited" | "difficulty_changed";
    before: unknown;
    after: unknown;
  }[];
};

/** Kuru çalışmanın bastığı, uygulamanın döndürdüğü özet. */
export type PilotResetSummary = {
  /** Bağlanılan veritabanının adı (`current_database()`); --confirm bunu ister. */
  database: string;
  deletes: PilotResetDeletes;
  /** trust_score/sayaçlar/revoked işareti sıfırlanan kullanıcı sayısı. */
  usersReset: number;
  /** quarantined → active yapılan soru sayısı. */
  questionsActivated: number;
  /** Silinmeyip kararı insana bırakılan satırlar. */
  manual: {
    retired: QuestionForManualDecision[];
    draft: QuestionForManualDecision[];
    liveEdited: LiveEditedQuestion[];
  };
};

/** Elle karar listesi: id sırasına göre, komut satırında okunaklı olsun. */
async function listQuestions(
  tx: DbExecutor,
  status: "retired" | "draft",
): Promise<QuestionForManualDecision[]> {
  return tx
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(eq(questions.status, status))
    .orderBy(questions.id);
}

/**
 * Pilot durumunu sıfırlar ve ne yaptığını döndürür. Verilen transaction
 * işlevin dışında açılır ve dışında işlenir (ya da geri sarılır) — kuru
 * çalışma ile uygulama arasındaki fark yalnızca budur.
 */
export async function resetPilotState(tx: PilotResetTx): Promise<PilotResetSummary> {
  // Başka yazıcıları dışarıda tut: yazdığı HER tabloyu tek deyimde kilitle.
  // SHARE ROW EXCLUSIVE yazanı durdurur, okuyanı durdurmaz. O anda yazan biri
  // varsa kilit birkaç saniye beklenir (lock_timeout), alınamazsa komut tek
  // satır yazmadan durur. Boştaki bir uygulama kilide takılmaz; onu durdurmak
  // komutu çalıştıranın işidir.
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(
    sql`lock table questions, question_reports, question_revisions,
        game_answers, game_sessions, question_stats, rejected_answers,
        accepted_answers, users, question_reviews in share row exclusive mode`,
  );

  // Bağlı olunan veritabanının adı: --confirm karşılaştırması CLI'da bu
  // transaction'ın içinde, ilk yazmadan ÖNCE yapılır; özetin adı da buradan
  // gelir, yani iki okuma arasında fark oluşamaz.
  const nameResult = await tx.execute(sql`select current_database() as database`);
  const database = (nameResult.rows[0] as { database: string }).database;

  // Elle karar listeleri silmelerden ÖNCE okunur — revizyonları silmek eski
  // değerin kaydını götürür, değer önce görülmeli.
  const retired = await listQuestions(tx, "retired");
  const draft = await listQuestions(tx, "draft");

  const editRows = await tx
    .select({
      id: questions.id,
      letter: questions.letter,
      clue: questions.clue,
      // WHERE daraltıyor ama drizzle select'in tipini daraltmaz; aşağıda
      // güvenli sayılan bir dönüşüm yapılıyor.
      type: questionRevisions.type,
      before: questionRevisions.before,
      after: questionRevisions.after,
    })
    .from(questionRevisions)
    .innerJoin(questions, eq(questionRevisions.questionId, questions.id))
    .where(
      and(
        isNull(questionRevisions.revertedAt),
        inArray(questionRevisions.type, ["clue_edited", "difficulty_changed"]),
      ),
    )
    .orderBy(questions.id, questionRevisions.id);

  const liveEdited: LiveEditedQuestion[] = [];
  for (const row of editRows) {
    const edit = {
      type: row.type as "clue_edited" | "difficulty_changed",
      before: row.before,
      after: row.after,
    };
    const previous = liveEdited[liveEdited.length - 1];
    if (previous && previous.id === row.id) previous.edits.push(edit);
    else liveEdited.push({ id: row.id, letter: row.letter, clue: row.clue, edits: [edit] });
  }

  // Silmeler. Tablolar yukarıda kilitli; sıralamada tek zorunluluk iç
  // hesapta: question_reports.session_id cascade DEĞİL, şikâyetler
  // oturumlardan önce silinmeli. game_answers oturuma cascade bağlı ama
  // açıkça önce silinir ki sayısı cascade'ten değil returning'den gelsin.
  const deletes: PilotResetDeletes = {
    questionReviews: (await tx.delete(questionReviews).returning({ id: questionReviews.id })).length,
    questionReports: (await tx.delete(questionReports).returning({ id: questionReports.id })).length,
    questionRevisions: (
      await tx.delete(questionRevisions).returning({ id: questionRevisions.id })
    ).length,
    gameAnswers: (await tx.delete(gameAnswers).returning({ id: gameAnswers.id })).length,
    gameSessions: (await tx.delete(gameSessions).returning({ id: gameSessions.id })).length,
    questionStats: (
      await tx.delete(questionStats).returning({ questionId: questionStats.questionId })
    ).length,
    rejectedAnswers: (
      await tx.delete(rejectedAnswers).returning({ questionId: rejectedAnswers.questionId })
    ).length,
    acceptedAnswers: (
      await tx
        .delete(acceptedAnswers)
        .where(inArray(acceptedAnswers.origin, ["moderator", "consensus"]))
        .returning({ id: acceptedAnswers.id })
    ).length,
  };

  // Kullanıcı sıfırlaması yalnız zaten bozulmuş satırları yakalar: ikinci
  // çalıştırma 0 raporlar ve "kim dokunulmadı" ile "kim sıfırlandı"
  // birbirine karışmaz. Hesaplar, roller ve oturum açma kayıtlarına buradan
  // hiç dokunulmaz.
  const usersReset = (
    await tx
      .update(users)
      .set({
        trustScore: 0.5,
        reportsResolved: 0,
        reportsAccurate: 0,
        goldSeen: 0,
        goldCorrect: 0,
        contributionsRevokedAt: null,
      })
      .where(
        or(
          ne(users.trustScore, 0.5),
          ne(users.reportsResolved, 0),
          ne(users.reportsAccurate, 0),
          ne(users.goldSeen, 0),
          ne(users.goldCorrect, 0),
          isNotNull(users.contributionsRevokedAt),
        ),
      )
      .returning({ id: users.id })
  ).length;

  // Karantinadaki sorular oyuna geri döner: pilot bunları yeniden toparlar.
  // retired ve draft yukarıda listelendi; onlara buradan dokunulmaz.
  const questionsActivated = (
    await tx
      .update(questions)
      .set({ status: "active" })
      .where(eq(questions.status, "quarantined"))
      .returning({ id: questions.id })
  ).length;

  return { database, deletes, usersReset, questionsActivated, manual: { retired, draft, liveEdited } };
}
