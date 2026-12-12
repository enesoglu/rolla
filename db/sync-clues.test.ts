// DB'ye dokunuyor: hedef yerel değilse çalışmayı reddeder. DB'ye dokunan ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Yalnızca aşağıdaki derleme denetimi için: paylaşılan havuza hiç sorgu
// gönderilmez (it.skip gövdesi çalışmaz), modül yüklenince bağlantı da
// açılmaz.
import { db as sharedDb } from "../lib/db";
import type { DbExecutor } from "../lib/db-executor";
import { acceptedAnswers, questionRevisions, questions } from "./schema";
import { normalizeAnswer } from "./normalize";
import { syncClues, type ClueFile, type SyncTx } from "./sync-clues";
import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";

/**
 * Bu dosya kendi tek kullanımlık veritabanında çalışır (tests/support/
 * throwaway-db.ts): paylaşılan rolla_test'e hiç kilit koymaz, hiç satırını
 * silmez. Sayılar da bu yüzden kesin — "en az" yok.
 */
let tw: ThrowawayDb;

beforeAll(async () => {
  tw = await createThrowawayDatabase("clues");
});

afterAll(async () => {
  await tw.drop();
});

/**
 * Test gövdesini transaction içinde çalıştırıp HER ZAMAN geri sarar:
 * fikstürler de transaction'ın içinde yaratılır, yani her test boş
 * veritabanıyla başlar ve veritabanını boş bırakır.
 */
class AlwaysRollback extends Error {}

async function rolledBack<T>(work: (tx: SyncTx) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await tw.db.transaction(async (tx) => {
      value = await work(tx);
      throw new AlwaysRollback();
    });
  } catch (error) {
    if (!(error instanceof AlwaysRollback)) throw error;
  }
  return value as T;
}

type Scenario = {
  qA: number;
  qB: number;
  qC: number;
  qD: number;
  qE1: number;
  qE2: number;
  qF: number;
  qG: number;
  qY: number;
  qZ: number;
  /** qA'nın "eski cevap" satırı: yerinde güncellendiğini kanıtlar. */
  keptAnswerId: number;
  /** qA'nın moderatör cevabı: dokunulmazlığını kanıtlar. */
  modAnswerId: number;
};

/**
 * Kapsamın her kuralını örnekleyen fikstür: değişecek soru (qA), canlı
 * revizyonla korunan (qB), 'play' zorluklu (qC), GERİ ALINMIŞ revizyonlu
 * (qD), aynı kaynak id'yi paylaşan iki soru (qE1/qE2), skip işaretlenecek
 * (qF), harf uyuşmazlığı yaşayacak (qG), bozuk üslup satırına denk gelecek
 * (qY) ve aralık dışı zorluk satırına denk gelecek (qZ) sorular.
 */
async function plantScenario(executor: DbExecutor): Promise<Scenario> {
  const [qA] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "a",
      clue: "eski metin",
      difficulty: 2,
      style: "duz",
      status: "active",
      difficultySource: "estimate",
      sourceMaddeId: 101,
    })
    .returning({ id: questions.id });
  const [qB] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "b",
      clue: "moderatör ipucu",
      difficulty: 2,
      style: "duz",
      status: "active",
      difficultySource: "estimate",
      sourceMaddeId: 102,
    })
    .returning({ id: questions.id });
  const [qC] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "c",
      clue: "play ipucu",
      difficulty: 2,
      style: "duz",
      status: "active",
      difficultySource: "play",
      sourceMaddeId: 103,
    })
    .returning({ id: questions.id });
  const [qD] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "d",
      clue: "geri alınmış",
      difficulty: 2,
      status: "active",
      sourceMaddeId: 104,
    })
    .returning({ id: questions.id });
  const [qE1] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "e", clue: "çift bir", sourceMaddeId: 105 })
    .returning({ id: questions.id });
  const [qE2] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "e", clue: "çift iki", sourceMaddeId: 105 })
    .returning({ id: questions.id });
  const [qF] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "f", clue: "skip ipucu", sourceMaddeId: 106 })
    .returning({ id: questions.id });
  const [qG] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "g", clue: "harf ipucu", sourceMaddeId: 107 })
    .returning({ id: questions.id });
  const [qY] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "y", clue: "y uslubu", style: "duz", sourceMaddeId: 112 })
    .returning({ id: questions.id });
  const [qZ] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "z", clue: "kötü zorluk", sourceMaddeId: 110 })
    .returning({ id: questions.id });

  const [keptAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: qA.id,
      answerText: "eski cevap",
      normalizedAnswer: normalizeAnswer("eski cevap"),
      isCanonical: true,
      origin: "seed",
    })
    .returning({ id: acceptedAnswers.id });
  await executor.insert(acceptedAnswers).values({
    questionId: qA.id,
    answerText: "gidecek cevap",
    normalizedAnswer: normalizeAnswer("gidecek cevap"),
    origin: "seed",
  });
  const [modAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: qA.id,
      answerText: "mod cevabı",
      normalizedAnswer: normalizeAnswer("mod cevabı"),
      origin: "moderator",
    })
    .returning({ id: acceptedAnswers.id });
  await executor.insert(acceptedAnswers).values({
    questionId: qB.id,
    answerText: "eski b cevabı",
    normalizedAnswer: normalizeAnswer("eski b cevabı"),
    isCanonical: true,
    origin: "seed",
  });
  await executor.insert(acceptedAnswers).values({
    questionId: qC.id,
    answerText: "c cevabı",
    normalizedAnswer: normalizeAnswer("c cevabı"),
    isCanonical: true,
    origin: "seed",
  });

  // qB'nin iki canlı revizyonu: ipucu ve zorluk yazılmaz, listelenir.
  await executor.insert(questionRevisions).values([
    { questionId: qB.id, type: "clue_edited", before: { clue: "eski b" }, after: { clue: "moderatör ipucu" } },
    { questionId: qB.id, type: "difficulty_changed", before: { difficulty: 2 }, after: { difficulty: 3 } },
    // qD'nin revizyonu GERİ ALINMIŞ: canlı sayılmaz, koruma yoktur.
    {
      questionId: qD.id,
      type: "clue_edited",
      before: { clue: "daha eski" },
      after: { clue: "geri alınmış" },
      revertedAt: new Date("2030-06-02T00:00:00Z"),
    },
  ]);

  return {
    qA: qA.id,
    qB: qB.id,
    qC: qC.id,
    qD: qD.id,
    qE1: qE1.id,
    qE2: qE2.id,
    qF: qF.id,
    qG: qG.id,
    qY: qY.id,
    qZ: qZ.id,
    keptAnswerId: keptAnswer.id,
    modAnswerId: modAnswer.id,
  };
}

/** Fikstür dosyası: her satır kuralın birini örnekler. */
const TR_FILE: ClueFile = {
  path: "tr-fikstur.jsonl",
  rows: [
    // qA: ipucu, zorluk ve üslup değişir; cevaplardan biri eklenir, biri
    // kanonikliği kaptırır, biri silinir; "mod cevabı" moderatör satırıyla
    // aynı normalize biçimde olduğu için yeniden eklenmez.
    {
      letter: "a",
      clue: "yeni metin",
      accepted: ["yeni cevap", "ESKİ CEVAP", "mod cevabı"],
      difficulty: 3,
      style: "zipir",
      source_madde_id: 101,
    },
    // qB: ipucu ve zorluk canlı revizyonla korumalı; üslup ve cevaplar
    // eşitlenmeye devam eder.
    {
      letter: "b",
      clue: "dosyanın istediği b ipucusu",
      accepted: ["yeni b cevabı"],
      difficulty: 1,
      style: "zipir",
      source_madde_id: 102,
    },
    // qC: zorluk 'play' kaynaklı, yazılmaz; ipucu değişir.
    { letter: "c", clue: "yeni c ipucusu", accepted: ["c cevabı"], difficulty: 1, source_madde_id: 103 },
    // qD: revizyon geri alınmış — koruma yok, ipucu değişir.
    { letter: "d", clue: "yeni d ipucusu", accepted: ["d cevabı"], source_madde_id: 104 },
    // qE1/qE2: kaynak id iki soruya denk.
    { letter: "e", clue: "çift", accepted: ["e cevabı"], source_madde_id: 105 },
    // qF: üretimde atlanmış ama soru veritabanında duruyor.
    { letter: "f", skip: true, source_madde_id: 106 },
    // qG: harf uyuşmazlığı — sorun satırı, hiçbir şey yazılmaz.
    { letter: "h", clue: "harf kaydı", accepted: ["g cevabı"], source_madde_id: 107 },
    // Veritabanında yok: db:seed ekleyecek, bu komut değil.
    { letter: "y", clue: "yeni soru", accepted: ["y cevabı"], source_madde_id: 999 },
    // qZ: zorluk aralık dışı — satır listelenir, yarım uygulanmaz.
    { letter: "z", clue: "yeni z ipucusu", accepted: ["z cevabı"], difficulty: 9, source_madde_id: 110 },
    // qY: üslup geçersiz — satır listelenir, yarım uygulanmaz. Tür iki kez
    // dönüyor: JSON'a ne yazıldıysa gelir, dosya verisi tür sözü vermez.
    {
      letter: "y",
      clue: "yeni y ipucusu",
      accepted: ["y cevabı"],
      style: "zipirr" as unknown as "duz" | "zipir",
      source_madde_id: 112,
    },
  ],
};

describe("db/sync-clues — syncClues", () => {
  it("tüm kuralları tek işlemde uygular, dokunulmayanı korur, özetini döndürür", async () => {
    await rolledBack(async (tx) => {
      const f = await plantScenario(tx);
      const summary = await syncClues(tx, { locale: "tr", files: [TR_FILE] });

      // --- özet: tek kullanımlık veritabanı, sayılar kesin ---
      expect(summary.database).toBe(tw.name);
      expect(summary.locale).toBe("tr");
      expect(summary.rowsRead).toBe(10);
      expect(summary.rowsSkippedInFile).toBe(1);
      expect(summary.changes.clues).toEqual([
        { id: f.qA, letter: "a", before: "eski metin", after: "yeni metin" },
        { id: f.qC, letter: "c", before: "play ipucu", after: "yeni c ipucusu" },
        { id: f.qD, letter: "d", before: "geri alınmış", after: "yeni d ipucusu" },
      ]);
      expect(summary.changes.difficulty).toBe(1);
      expect(summary.changes.style).toBe(2);
      expect(summary.changes.answersAdded).toBe(3);
      expect(summary.changes.answersChanged).toBe(1);
      expect(summary.changes.answersRemoved).toBe(2);

      expect(summary.protectedFields).toEqual([
        {
          id: f.qB,
          letter: "b",
          clue: "moderatör ipucu",
          field: "clue",
          before: "moderatör ipucu",
          after: "dosyanın istediği b ipucusu",
          why: "moderator_revision",
          file: "tr-fikstur.jsonl",
          line: 2,
        },
        {
          id: f.qB,
          letter: "b",
          clue: "moderatör ipucu",
          field: "difficulty",
          before: 2,
          after: 1,
          why: "moderator_revision",
          file: "tr-fikstur.jsonl",
          line: 2,
        },
        {
          id: f.qC,
          letter: "c",
          clue: "play ipucu",
          field: "difficulty",
          before: 2,
          after: 1,
          why: "difficulty_source_play",
          file: "tr-fikstur.jsonl",
          line: 3,
        },
      ]);

      expect(summary.missing).toEqual([
        { file: "tr-fikstur.jsonl", line: 8, sourceId: 999, letter: "y", clue: "yeni soru" },
      ]);
      expect(summary.ambiguousSources).toEqual([
        { file: "tr-fikstur.jsonl", line: 5, sourceId: 105, questionIds: [f.qE1, f.qE2] },
      ]);
      expect(summary.skippedExisting).toEqual([
        { id: f.qF, letter: "f", clue: "skip ipucu", file: "tr-fikstur.jsonl", line: 6 },
      ]);
      expect(summary.problems.map((problem) => problem.line)).toEqual([7, 9, 10]);

      // --- tx içinde: ne yazıldı, ne korundu ---
      // qA yerinde güncellendi: id, harf, dil, kaynak id ve status durur.
      const [qA] = await tx.select().from(questions).where(eq(questions.id, f.qA));
      expect(qA).toMatchObject({
        id: f.qA,
        locale: "tr",
        letter: "a",
        clue: "yeni metin",
        difficulty: 3,
        style: "zipir",
        status: "active",
        sourceMaddeId: 101,
      });

      // qA'nın cevapları: eklenen kanonik, kalan kanonikliği kaptı, silinen
      // gitti, moderatör satırı hiç dokunulmadı. Kalan satır AYNI id ile
      // güncellendi — id'ler, oturumlar ve raporlar geçerli kalır.
      const qAAnswers = await tx
        .select({ answerText: acceptedAnswers.answerText, origin: acceptedAnswers.origin, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qA))
        .orderBy(acceptedAnswers.id);
      expect(qAAnswers).toEqual([
        { answerText: "ESKİ CEVAP", origin: "seed", isCanonical: false },
        { answerText: "mod cevabı", origin: "moderator", isCanonical: false },
        { answerText: "yeni cevap", origin: "seed", isCanonical: true },
      ]);
      const [keptRow] = await tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.keptAnswerId));
      expect(keptRow.answerText).toBe("ESKİ CEVAP");
      expect(keptRow.isCanonical).toBe(false);
      const [modRow] = await tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.modAnswerId));
      expect(modRow).toMatchObject({ answerText: "mod cevabı", origin: "moderator", isCanonical: false });

      // qB: canlı revizyon ipucu ve zorluğu korur; üslup ve cevaplar eşitlenir.
      const [qB] = await tx.select().from(questions).where(eq(questions.id, f.qB));
      expect(qB).toMatchObject({ clue: "moderatör ipucu", difficulty: 2, style: "zipir" });
      const qBAnswers = await tx
        .select({ answerText: acceptedAnswers.answerText, isCanonical: acceptedAnswers.isCanonical, origin: acceptedAnswers.origin })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qB));
      expect(qBAnswers).toEqual([{ answerText: "yeni b cevabı", isCanonical: true, origin: "seed" }]);
      expect((await tx.select({ id: questionRevisions.id }).from(questionRevisions).where(eq(questionRevisions.questionId, f.qB))).length).toBe(2);

      // qC: 'play' zorluğu yazılmaz; ipucu yazılır.
      const [qC] = await tx.select().from(questions).where(eq(questions.id, f.qC));
      expect(qC).toMatchObject({ clue: "yeni c ipucusu", difficulty: 2, difficultySource: "play" });

      // qD: geri alınmış revizyon koruma değildir.
      const [qD] = await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qD));
      expect(qD.clue).toBe("yeni d ipucusu");

      // Dokunulmaması gerekenler olduğu gibi durur.
      for (const [id, clue] of [
        [f.qE1, "çift bir"],
        [f.qE2, "çift iki"],
        [f.qF, "skip ipucu"],
        [f.qG, "harf ipucu"],
        [f.qY, "y uslubu"],
        [f.qZ, "kötü zorluk"],
      ] as const) {
        expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, id)))[0].clue).toBe(clue);
      }
      const [qY] = await tx.select().from(questions).where(eq(questions.id, f.qY));
      expect(qY.style).toBe("duz");

      // Hiçbir soru eklenmedi: veritabanında hâlâ fikstürdeki 10 soru var.
      expect((await tx.select({ id: questions.id }).from(questions)).length).toBe(10);
    });

    // Geri sarma sonrası: tek kullanımlık veritabanı yine boş — fikstürler
    // de transaction'ın içindeydi, hiçbiri kalıcılaşmadı.
    expect(await tw.db.select({ id: questions.id }).from(questions)).toEqual([]);
  });

  it("ikinci çalıştırma hiçbir değişiklik bulmaz; listeler kalıcıdır", async () => {
    await rolledBack(async (tx) => {
      const f = await plantScenario(tx);

      await syncClues(tx, { locale: "tr", files: [TR_FILE] });
      const second = await syncClues(tx, { locale: "tr", files: [TR_FILE] });

      expect(second.changes).toEqual({
        clues: [],
        difficulty: 0,
        style: 0,
        answersAdded: 0,
        answersChanged: 0,
        answersRemoved: 0,
      });

      // Listeler değişiklik değildir: veritabanında olmayan satır, çift
      // kaynak, skip, bozuk satırlar ve korumalı alanlar her koşuda
      // listelenmeye devam eder.
      expect(second.protectedFields.map((entry) => [entry.id, entry.field])).toEqual([
        [f.qB, "clue"],
        [f.qB, "difficulty"],
        [f.qC, "difficulty"],
      ]);
      expect(second.missing).toHaveLength(1);
      expect(second.ambiguousSources).toHaveLength(1);
      expect(second.skippedExisting).toHaveLength(1);
      expect(second.problems.map((problem) => problem.line)).toEqual([7, 9, 10]);
    });
  });

  it("dil havuzları ayrıdır: en satırı source_entry_id ile eşleşir, tr satırı en sorusuna dokunmaz", async () => {
    await rolledBack(async (tx) => {
      // İki dil AYNI kaynak id'yi taşır: TDK madde id'leri ile WordNet entry
      // id'leri çakışır (bkz. db/seed.ts).
      const [qEn] = await tx
        .insert(questions)
        .values({ locale: "en", letter: "a", clue: "english clue", status: "active", sourceMaddeId: 108 })
        .returning({ id: questions.id });
      const [qTr] = await tx
        .insert(questions)
        .values({ locale: "tr", letter: "a", clue: "türkçe ipucu", status: "active", sourceMaddeId: 108 })
        .returning({ id: questions.id });

      const trRun = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "tr.jsonl", rows: [{ letter: "a", clue: "türkçe yeni", accepted: ["tr"], source_madde_id: 108 }] }],
      });
      expect(trRun.changes.clues).toEqual([{ id: qTr.id, letter: "a", before: "türkçe ipucu", after: "türkçe yeni" }]);
      // en havuzundaki soru tr koşusundan çıkmaz.
      expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, qEn.id)))[0].clue).toBe("english clue");

      const enRun = await syncClues(tx, {
        locale: "en",
        files: [{ path: "en.jsonl", rows: [{ letter: "a", clue: "english clue v2", accepted: ["en"], source_entry_id: 108 }] }],
      });
      expect(enRun.changes.clues).toEqual([{ id: qEn.id, letter: "a", before: "english clue", after: "english clue v2" }]);
      expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, qTr.id)))[0].clue).toBe("türkçe yeni");
    });
  });

  /** Tek soruluk fikstür: `a` harfi, kaynak 501, verilen cevaplarla. */
  async function plantQuestion(
    tx: SyncTx,
    answers: { text: string; canonical: boolean; origin: "seed" | "moderator" }[],
  ): Promise<number> {
    const [q] = await tx
      .insert(questions)
      .values({ letter: "a", clue: "ipucu", difficulty: 1, sourceMaddeId: 501 })
      .returning({ id: questions.id });
    await tx.insert(acceptedAnswers).values(
      answers.map((answer) => ({
        questionId: q.id,
        answerText: answer.text,
        normalizedAnswer: normalizeAnswer(answer.text),
        isCanonical: answer.canonical,
        origin: answer.origin,
      })),
    );
    return q.id;
  }
  const row501 = { letter: "a", clue: "ipucu", difficulty: 1, source_madde_id: 501 };

  it("dosyanın ilk cevabını moderatör eklemişse cevaplar olduğu gibi kalır ve listelenir", async () => {
    await rolledBack(async (tx) => {
      const questionId = await plantQuestion(tx, [
        { text: "asıl", canonical: true, origin: "seed" },
        { text: "Aday", canonical: false, origin: "moderator" },
      ]);
      const readRows = () =>
        tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId)).orderBy(acceptedAnswers.id);
      const before = await readRows();

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, accepted: ["aday", "yeni", "asıl"] }] }],
      });

      expect(await readRows()).toEqual(before);
      expect(summary.protectedFields).toEqual([
        expect.objectContaining({ id: questionId, field: "answers", before: "asıl", after: "aday", why: "answer_not_seed" }),
      ]);
    });
  });

  it("kanonik cevap tohum değilse işareti ondan alınmaz: cevaplar kalır ve listelenir", async () => {
    await rolledBack(async (tx) => {
      const questionId = await plantQuestion(tx, [
        { text: "asıl", canonical: false, origin: "seed" },
        { text: "aday", canonical: true, origin: "moderator" },
      ]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, accepted: ["asıl", "yeni"] }] }],
      });

      const rows = await tx
        .select({ text: acceptedAnswers.answerText, canonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, questionId))
        .orderBy(acceptedAnswers.id);
      expect(rows).toEqual([{ text: "asıl", canonical: false }, { text: "aday", canonical: true }]);
      expect(summary.protectedFields.map((field) => [field.field, field.before, field.after])).toEqual([
        ["answers", "aday", "asıl"],
      ]);
    });
  });

  it("ilk cevabı geçersiz satır listelenir, soruya dokunulmaz", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "asıl", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, clue: "yeni", accepted: ["!!", "asıl"] }] }],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("aynı kaynak id iki dosyada geçerse ikisi de listelenir, hiçbiri yazılmaz", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "asıl", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [
          { path: "bir.jsonl", rows: [{ ...row501, clue: "bir", accepted: ["asıl"] }] },
          { path: "iki.jsonl", rows: [{ ...row501, clue: "iki", accepted: ["asıl"] }] },
        ],
      });

      expect(summary.problems.map((p) => p.file)).toEqual(["bir.jsonl", "iki.jsonl"]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("aynı kaynak id hem skip hem normal satırdaysa soruya dokunulmaz", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "asıl", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [
          {
            path: "a.jsonl",
            rows: [
              // Atlanan satırın kullanılmayan alanı bozuk olsa da sayılır.
              { skip: true, source_madde_id: 501, accepted: null } as unknown as ClueFile["rows"][number],
              { ...row501, clue: "yeni", accepted: ["asıl"] },
            ],
          },
        ],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1, 2]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("tipi bozuk satırlar listelenir, öbürleri işlenmeye devam eder", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "asıl", canonical: true, origin: "seed" }]);
      const broken = [
        null,
        { ...row501, source_madde_id: "501", accepted: ["asıl"] },
        { ...row501, source_madde_id: 2_147_483_648, accepted: ["asıl"] },
        { ...row501, source_madde_id: undefined, accepted: [7] },
        { ...row501, source_madde_id: undefined, accepted: "asıl" },
        { ...row501, source_madde_id: undefined, clue: 7, accepted: ["asıl"] },
      ] as unknown as ClueFile["rows"];

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [...broken, { ...row501, clue: "yeni", accepted: ["asıl"] }] }],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(summary.changes.clues.map((c) => c.after)).toEqual(["yeni"]);
    });
  });

  it("ortasında hata: transaction her satırı olduğu gibi bırakır", async () => {
    // Bu deneyin satırları KALICI olmalı: "hiçbir şey gitmedi" ancak
    // commit edilmiş satırlarda kanıtlanır. Dosyadaki son koşu — arkasında
    // kalan fikstürleri tek kullanımlık veritabanının düşürülmesi süpürür.
    const f = await plantScenario(tw.db);

    let caught: unknown;
    let clueInsideTx: string | undefined;
    try {
      await tw.db.transaction(async (tx) => {
        const failing = executorThatFailsOnUpdateOf(acceptedAnswers, tx, async () => {
          const [row] = await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qA));
          clueInsideTx = row.clue;
        });
        await syncClues(failing, { locale: "tr", files: [TR_FILE] });
      });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).message).toContain("bilerek");
    // qA'nın ipucu hatadan ÖNCE gerçekten yazılmıştı: aşağıdaki eski değerler
    // "hiç yazılmadı"yı değil, geri sarılmayı kanıtlar.
    expect(clueInsideTx).toBeDefined();
    expect(clueInsideTx).not.toBe("eski metin");

    const [qA] = await tw.db.select().from(questions).where(eq(questions.id, f.qA));
    expect(qA).toMatchObject({ clue: "eski metin", difficulty: 2, style: "duz" });
    const [qD] = await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qD));
    expect(qD.clue).toBe("geri alınmış");
    expect(
      (await tw.db.select({ id: acceptedAnswers.id }).from(acceptedAnswers).where(eq(acceptedAnswers.questionId, f.qA))).length,
    ).toBe(3);
    const [keptRow] = await tw.db.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.keptAnswerId));
    expect(keptRow.answerText).toBe("eski cevap");
    expect(keptRow.isCanonical).toBe(true);
  });

  it.skip("paylaşılan havuz reddedilir — yalnızca derleme denetimi", () => {
    // @ts-expect-error paylaşılan db bir havuzdur; işlev yalnız gerçek transaction tutamacı alır
    syncClues(sharedDb, { locale: "tr", files: [] });
  });
});

/**
 * Verilen tablonun ilk update'ini bilerek patlatan executor: "ortasında hata →
 * her şey geri sarılır" deneyinin aracı. Patlamadan önce `beforeFailure`
 * çalışır. Kalan bütün çağrılar gerçek tx'e, this'i gerçek tx'e bağlı gider —
 * drizzle yöntemleri tx'in kendi alanlarını okur.
 */
function executorThatFailsOnUpdateOf(table: object, tx: SyncTx, beforeFailure: () => Promise<void>): SyncTx {
  return new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop !== "update") {
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
      return (...args: Parameters<typeof target.update>) => {
        if (args[0] !== table) return target.update(...args);
        const fail = async () => {
          await beforeFailure();
          throw new Error("deneme hatası: update bilerek patlatıldı");
        };
        return { set: () => ({ where: fail }) };
      };
    },
  });
}
