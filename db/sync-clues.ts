/**
 * Veritabanındaki soruları ipucu dosyalarıyla eşitleyen tek işlev.
 *
 * db:seed YENİ soru ekler: bir satırın kaynak id'si ve ipucu veritabanında
 * yoksa ikinci bir soru olarak girer. Yaklaşık 400 ipucu dosyalarda
 * düzeltildi; bu işlev VAR OLAN soruları dosyaya yaklaştırır — soru satırı
 * yerinde güncellenir, id'si değişmez, oturumlar/şikâyetler/oyun cevapları
 * o id'ye bağlı kalmaya devam eder.
 *
 * NE YAZILIR: ipucu, zorluk, üslup ve origin'i 'seed' olan kabul cevapları —
 * yalnızca dosyayla fark olan alanlar. Karşılaştırma db/seed.ts'in
 * yazdığı değerlerle yapılır: difficulty yoksa 2, style yoksa 'duz', cevap
 * listesi normalize edilerek tekilleştirilir, İLK cevap kanoniktir.
 *
 * NE YAZILMAZ: status, harf, dil ve kaynak id ASLA. Moderatörün canlı
 * (geri alınmamış) revizyonla değiştirdiği ipucu veya zorluk da yazılmaz;
 * zorluğun kaynağı 'play' ise o da yazılmaz — gerçek doğru bilme oranı
 * elimizdeki en iyi ölçüdür, tahminin üstüne yazılmaz. Bunlar listelenir.
 *
 * LİSTENİR, DOKUNULMAZ: veritabanında olmayan satırlar (db:seed gerekir),
 * birden çok soruya denk gelen ya da dosyalarda birden çok satırda geçen
 * kaynak id'ler (hangisi kastedildiği bilinemez), dosyanın skip işaretleyip veritabanında durduğu satırlar
 * (db:seed onları da atlar: insan kararı ister), harfi soruyla uyuşmayan
 * satırlar ve bozuk satırlar. Bir satır ya bütünüyle uygulanır ya bütünüyle
 * listelenir: yarım satır yazılmaz.
 *
 * Kabul cevapları yalnız tohum satırları üzerinden eşitlenir: moderatör ve
 * konsensüs cevapları kalır, metinleri değişmez. Normalize edilmiş hâli
 * tabloda zaten var olan cevap (hangi origin'den olursa olsun) yeniden
 * eklenmez. Kanonik işareti tohum olmayan bir satıra verilecek ya da ondan
 * alınacaksa bu o satıra yazmak olurdu: cevaplar olduğu gibi kalır, listelenir.
 *
 * İşlev kendisine verilen transaction İÇİNDE çalışır; ya hepsi ya hiçbiri.
 * Parametre gerçek bir transaction tutamacı olmak zorunda (SyncTx): paylaşılan
 * havuz (lib/db) bu tipi karşılamaz, yanlışlıkla syncClues(db, ...) yazmak
 * derleme hatasıdır — havuz üzerinde kilit deyimi çalışmaz ve yarım eşitleme
 * kalır.
 *
 * Kuru çalışma aynı işlevi çağırıp transaction'ı geri sarar (bkz.
 * db/apply-command.ts). Bastığı sayılar uygulanan sayıların ta kendisidir.
 */
import { and, eq, isNull, sql } from "drizzle-orm";

import type { DbExecutor } from "../lib/db-executor";
import { acceptedAnswers, questionRevisions, questions } from "./schema";
import { normalizeAnswer } from "./normalize";

/**
 * syncClues'in kabul ettiği tek şey: gerçek bir transaction tutamacı.
 * rollback() yalnız db.transaction'ın callback'ine verilen tutamacında var;
 * paylaşılan havuzda yok. Bu yüzden syncClues(db, ...) derlenmez.
 */
export type SyncTx = DbExecutor & { rollback(): never };

/** Havuzun dili; kaynak id hangi alandan okunacağı buna bağlı (bkz. db/seed.ts). */
export type SyncLocale = "tr" | "en";

/**
 * db/seed.ts'in ClueRow'uyla aynı biçim. Tür ayrı tutulur: iki dosya ayrı
 * yaşasa da biçim beraber kaymasın diye alan adları ve anlamları birebir
 * db/seed.ts'i izler; orası biçimin tek kaynağıdır.
 */
export type ClueFileRow = {
  letter?: string;
  clue?: string;
  accepted?: string[];
  difficulty?: number;
  style?: "duz" | "zipir";
  /** Türkçe kaynağın (TDK) madde id'si. */
  source_madde_id?: number;
  /** İngilizce kaynağın (WordNet) entry id'si — source_madde_id alanına yazılır. */
  source_entry_id?: number;
  skip?: boolean;
  reason?: string;
};

/** Kaynak id hangi alandan okunur — dile göre; db/seed.ts ile aynı kural. */
const SOURCE_ID_FIELD = { tr: "source_madde_id", en: "source_entry_id" } as const;

/** Postgres `integer` aralığında pozitif tam sayı; aralık dışı değer sorguyu düşürürdü. */
function isSourceId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 2_147_483_647;
}

/**
 * Satırın tipleri bildirilen gibi mi? Dosya dışarıdan gelir: metin olarak
 * yazılmış bir kaynak id ("106") Postgres'te aynı soruyu bulur ama yinelenme
 * denetiminden kaçardı; metin olmayan cevap da bütün eşitlemeyi düşürürdü.
 */
export function rowTypeProblem(row: unknown): string | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return "satır bir JSON nesnesi değil";
  const { letter, clue, accepted, source_madde_id, source_entry_id } = row as Record<string, unknown>;
  const isText = (value: unknown) => value === undefined || typeof value === "string";
  if (!isText(letter) || !isText(clue)) return "letter ve clue metin olmalı";
  if (accepted !== undefined && !(Array.isArray(accepted) && accepted.every((a) => typeof a === "string"))) {
    return "accepted bir metin listesi olmalı";
  }
  for (const id of [source_madde_id, source_entry_id]) {
    if (id !== undefined && !isSourceId(id)) return "kaynak id 1 ile 2147483647 arasında tam sayı olmalı";
  }
  return null;
}

/** Mantık dosyayı açmaz; satırlar çekilmiş halde gelir, yol iletilerde geçer. */
export type ClueFile = { path: string; rows: ClueFileRow[] };

export type SyncCluesInput = {
  locale: SyncLocale;
  files: ClueFile[];
};

/** Değişen ipucu: eski ve yeni metin komut çıktısında görünür. */
export type ChangedClue = { id: number; letter: string; before: string; after: string };

/** Koruma altında yazılmayan alan: moderatör revizyonu ya da 'play' zorluk. */
export type ProtectedField = {
  id: number;
  letter: string;
  clue: string;
  field: "clue" | "difficulty" | "answers";
  before: number | string;
  after: number | string;
  why: "moderator_revision" | "difficulty_source_play" | "answer_not_seed";
  file: string;
  line: number;
};

/** Veritabanında olmayan satır: db:seed ekleyecek, bu komut değil. */
export type MissingRow = { file: string; line: number; sourceId: number; letter: string; clue: string };

/** Kaynak id birden çok soruya denk: hangisi kastedildiği bilinemez. */
export type AmbiguousSource = { file: string; line: number; sourceId: number; questionIds: number[] };

/** Dosyanın skip işaretlediği satır ama soru veritabanında duruyor. */
export type SkippedExisting = { id: number; letter: string; clue: string; file: string; line: number };

/** Bozuk ya da sözleşmeye uymayan satır; insan bakacak. */
export type ProblemRow = { file: string; line: number; detail: string };

export type SyncCluesChanges = {
  /** Her değişen ipucun kendisi: eski ve yeni metin. */
  clues: ChangedClue[];
  difficulty: number;
  style: number;
  answersAdded: number;
  answersChanged: number;
  answersRemoved: number;
};

/** Kuru çalışmanın bastığı, uygulamanın döndürdüğü özet. */
export type SyncCluesSummary = {
  /** Bağlanılan veritabanının adı (`current_database()`); --confirm bunu ister. */
  database: string;
  locale: SyncLocale;
  files: string[];
  rowsRead: number;
  /** Dosyanın skip işaretlediği satır sayısı (db:seed de atlar). */
  rowsSkippedInFile: number;
  changes: SyncCluesChanges;
  protectedFields: ProtectedField[];
  missing: MissingRow[];
  ambiguousSources: AmbiguousSource[];
  skippedExisting: SkippedExisting[];
  problems: ProblemRow[];
};

/** Soruyu adıyla değil, dili ve kaynak id'siyle bulur — iki sözlüğün id'leri çakışır. */
function findQuestions(tx: SyncTx, locale: SyncLocale, sourceId: number) {
  return tx
    .select({
      id: questions.id,
      letter: questions.letter,
      clue: questions.clue,
      difficulty: questions.difficulty,
      style: questions.style,
      status: questions.status,
      difficultySource: questions.difficultySource,
    })
    .from(questions)
    .where(and(eq(questions.locale, locale), eq(questions.sourceMaddeId, sourceId)));
}

/**
 * Alanın canlı (geri alınmamış) moderatör revizyonu var mı? Geri alınmış
 * revizyon koruma değildir: soru dosyayla eşitlenebilir.
 */
async function hasLiveRevision(
  tx: SyncTx,
  questionId: number,
  type: "clue_edited" | "difficulty_changed",
): Promise<boolean> {
  const rows = await tx
    .select({ id: questionRevisions.id })
    .from(questionRevisions)
    .where(
      and(
        eq(questionRevisions.questionId, questionId),
        eq(questionRevisions.type, type),
        isNull(questionRevisions.revertedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Tohum cevaplarını dosyayla eşitler. Yalnız origin 'seed' satırları eklenir,
 * değişir veya silinir; kanonik olan dosyanın ilk cevabıdır (geçerliliğini
 * çağıran denetler). Bu, tohum olmayan bir satırın işaretini değiştirmeyi
 * gerektiriyorsa hiçbir şey yazmaz ve bugünkü kanonik cevabı döndürür.
 */
async function syncSeedAnswers(
  tx: SyncTx,
  summary: SyncCluesSummary,
  questionId: number,
  accepted: string[],
): Promise<{ currentCanonical: string } | null> {
  // db/seed.ts ile aynı tekilleştirme: normalize sonucu aynı varyantlar tek,
  // boş sonuçlar atlanır.
  const fileAnswers: { raw: string; normalized: string }[] = [];
  const seen = new Set<string>();
  for (const raw of accepted) {
    const normalized = normalizeAnswer(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    fileAnswers.push({ raw, normalized });
  }

  const existing = await tx
    .select({
      id: acceptedAnswers.id,
      answerText: acceptedAnswers.answerText,
      normalizedAnswer: acceptedAnswers.normalizedAnswer,
      isCanonical: acceptedAnswers.isCanonical,
      origin: acceptedAnswers.origin,
    })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, questionId));

  const byNorm = new Map(existing.map((row) => [row.normalizedAnswer, row]));

  const canonicalNorm = normalizeAnswer(accepted[0]);
  // Kanonik işareti tohum olmayan bir satıra verilecek ya da ondan alınacaksa.
  if (existing.some((row) => row.origin !== "seed" && row.isCanonical !== (row.normalizedAnswer === canonicalNorm))) {
    return { currentCanonical: existing.find((row) => row.isCanonical)?.answerText ?? "" };
  }

  for (const answer of fileAnswers) {
    // Aynı normalize edilmiş biçimde cevap zaten var (tohum, moderatör ya da
    // konsensüs): yeniden eklenmez.
    if (byNorm.has(answer.normalized)) continue;
    await tx.insert(acceptedAnswers).values({
      questionId,
      answerText: answer.raw,
      normalizedAnswer: answer.normalized,
      isCanonical: answer.normalized === canonicalNorm,
      origin: "seed",
    });
    summary.changes.answersAdded++;
  }

  for (const row of existing) {
    if (row.origin !== "seed") continue;
    const match = fileAnswers.find((answer) => answer.normalized === row.normalizedAnswer);
    if (!match) {
      await tx.delete(acceptedAnswers).where(eq(acceptedAnswers.id, row.id));
      summary.changes.answersRemoved++;
      continue;
    }
    const isCanonical = row.normalizedAnswer === canonicalNorm;
    if (row.answerText === match.raw && row.isCanonical === isCanonical) continue;
    // Yerinde güncelleme: satır id'si ve origin'i durur.
    await tx
      .update(acceptedAnswers)
      .set({ answerText: match.raw, isCanonical })
      .where(eq(acceptedAnswers.id, row.id));
    summary.changes.answersChanged++;
  }
  return null;
}

/**
 * Veritabanındaki soruları dosya satırlarıyla eşitler ve ne yaptığını
 * döndürür. Verilen transaction işlevin dışında açılır ve dışında işlenir
 * (ya da geri sarılır) — kuru çalışma ile uygulama arasındaki fark yalnızca
 * budur.
 */
export async function syncClues(tx: SyncTx, input: SyncCluesInput): Promise<SyncCluesSummary> {
  // Başka yazıcıları dışarıda tut: yazdığı HER tabloyu tek deyimde kilitle.
  // O anda yazan biri varsa kilit birkaç saniye beklenir (lock_timeout),
  // alınamazsa komut tek satır yazmadan durur.
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(sql`lock table questions, accepted_answers in share row exclusive mode`);

  const nameResult = await tx.execute(sql`select current_database() as database`);
  const database = (nameResult.rows[0] as { database: string }).database;

  const summary: SyncCluesSummary = {
    database,
    locale: input.locale,
    files: input.files.map((file) => file.path),
    rowsRead: 0,
    rowsSkippedInFile: 0,
    changes: { clues: [], difficulty: 0, style: 0, answersAdded: 0, answersChanged: 0, answersRemoved: 0 },
    protectedFields: [],
    missing: [],
    ambiguousSources: [],
    skippedExisting: [],
    problems: [],
  };

  const sourceIdOf = (row: ClueFileRow) =>
    input.locale === "en" ? row.source_entry_id : row.source_madde_id;
  const rowsPerSource = new Map<number, number>();
  for (const row of input.files.flatMap((file) => file.rows)) {
    // skip satırı ve başka alanı bozuk satır da sayılır: bir satır "bu soru
    // atlandı" derken öbürü aynı soruyu değiştirirse çelişki sessizce geçerdi.
    const sourceId = row && sourceIdOf(row);
    if (isSourceId(sourceId)) rowsPerSource.set(sourceId, (rowsPerSource.get(sourceId) ?? 0) + 1);
  }

  for (const file of input.files) {
    for (const [i, row] of file.rows.entries()) {
      const line = i + 1;
      summary.rowsRead++;

      const typeProblem = rowTypeProblem(row);
      if (typeProblem) {
        summary.problems.push({ file: file.path, line, detail: typeProblem });
        continue;
      }

      // Kaynak id hangi alandan okunacağı dile bağlı; değeri her iki dilde de
      // mevcut source_madde_id kolonunda saklanır.
      const sourceId = sourceIdOf(row);

      if (row.skip) {
        summary.rowsSkippedInFile++;
        // db:seed bu satırı atlar; veritabanında karşılığı varsa komut onu
        // da atlayacağı için insan görmeli. Karşılığı yoksa bir şey yapılmaz.
        if (sourceId) {
          const existing = await findQuestions(tx, input.locale, sourceId);
          for (const question of existing) {
            summary.skippedExisting.push({
              id: question.id,
              letter: question.letter,
              clue: question.clue,
              file: file.path,
              line,
            });
          }
        }
        continue;
      }

      if (!row.letter || !row.clue || !row.accepted?.length) {
        summary.problems.push({ file: file.path, line, detail: "zorunlu alan eksik (letter, clue, accepted)" });
        continue;
      }
      if (!sourceId) {
        summary.problems.push({ file: file.path, line, detail: `${SOURCE_ID_FIELD[input.locale]} eksik` });
        continue;
      }

      if (!normalizeAnswer(row.accepted[0])) {
        summary.problems.push({ file: file.path, line, detail: "ilk cevap geçersiz: kanonik cevap belirlenemez" });
        continue;
      }
      // İki satır aynı soruyu yazsaydı son okunan kazanır, komut her
      // çalıştırmada yeniden değişiklik bulurdu.
      if (rowsPerSource.get(sourceId)! > 1) {
        summary.problems.push({ file: file.path, line, detail: `kaynak ${sourceId} dosyalarda birden çok satırda` });
        continue;
      }

      const matches = await findQuestions(tx, input.locale, sourceId);
      if (matches.length === 0) {
        summary.missing.push({ file: file.path, line, sourceId, letter: row.letter, clue: row.clue });
        continue;
      }
      if (matches.length > 1) {
        summary.ambiguousSources.push({
          file: file.path,
          line,
          sourceId,
          questionIds: matches.map((question) => question.id),
        });
        continue;
      }

      const question = matches[0];

      // Sözleşme: satır soruya dili, kaynak id'si VE harfiyle bağlanır.
      // Harf asla yazılmaz; uyuşmazlık insan kararıdır.
      if (row.letter !== question.letter) {
        summary.problems.push({
          file: file.path,
          line,
          detail: `soru ${question.id} veritabanında '${question.letter}' harfinde, dosyada '${row.letter}'`,
        });
        continue;
      }

      // Satır düzeyinde doğrulama: kötü veri yarım uygulanmaz, satır listelenir.
      // (db/seed.ts aynı veriyi CHECK kısıtına takılacak şekilde yazamazdı;
      // burada dosya verisi güvenilmez sayılır.)
      const fileDifficulty = row.difficulty ?? 2;
      if (!Number.isInteger(fileDifficulty) || fileDifficulty < 1 || fileDifficulty > 3) {
        summary.problems.push({ file: file.path, line, detail: "difficulty 1 ile 3 arasında bir tam sayı olmalı" });
        continue;
      }
      const fileStyle = (row.style ?? "duz") as string;
      if (fileStyle !== "duz" && fileStyle !== "zipir") {
        summary.problems.push({ file: file.path, line, detail: "style yalnız 'duz' veya 'zipir' olabilir" });
        continue;
      }

      // İpucu: canlı moderatör revizyonu varsa eski değerin son kaydı
      // revizyondadır; üzerine yazmak o kaydı yalan yapar. Yazılmaz, listelenir.
      if (row.clue !== question.clue) {
        if (await hasLiveRevision(tx, question.id, "clue_edited")) {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "clue",
            before: question.clue,
            after: row.clue,
            why: "moderator_revision",
            file: file.path,
            line,
          });
        } else {
          await tx.update(questions).set({ clue: row.clue }).where(eq(questions.id, question.id));
          summary.changes.clues.push({
            id: question.id,
            letter: question.letter,
            before: question.clue,
            after: row.clue,
          });
        }
      }

      // Zorluk: canlı revizyon veya 'play' kaynağı yazmayı engeller. 'play',
      // elimizdeki en iyi zorluk ölçüsüdür; tahminin üstüne yazılmaz.
      if (fileDifficulty !== question.difficulty) {
        if (await hasLiveRevision(tx, question.id, "difficulty_changed")) {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "difficulty",
            before: question.difficulty,
            after: fileDifficulty,
            why: "moderator_revision",
            file: file.path,
            line,
          });
        } else if (question.difficultySource === "play") {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "difficulty",
            before: question.difficulty,
            after: fileDifficulty,
            why: "difficulty_source_play",
            file: file.path,
            line,
          });
        } else {
          await tx.update(questions).set({ difficulty: fileDifficulty }).where(eq(questions.id, question.id));
          summary.changes.difficulty++;
        }
      }

      // Üslup revizyonla korunmaz: dosya havuzun üslup dengesinin kaynağıdır.
      if (fileStyle !== question.style) {
        await tx
          .update(questions)
          .set({ style: fileStyle as "duz" | "zipir" })
          .where(eq(questions.id, question.id));
        summary.changes.style++;
      }

      // Kabul cevapları clue/zorluk korumasından bağımsız eşitlenir.
      const blocked = await syncSeedAnswers(tx, summary, question.id, row.accepted);
      if (blocked) {
        summary.protectedFields.push({
          id: question.id,
          letter: question.letter,
          clue: question.clue,
          field: "answers",
          before: blocked.currentCanonical,
          after: row.accepted[0],
          why: "answer_not_seed",
          file: file.path,
          line,
        });
      }
    }
  }

  return summary;
}
