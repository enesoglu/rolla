/**
 * DB testleri için tek kullanımlık fikstürler. Testler GERÇEK geliştirme
 * veritabanına yazar ve o veritabanı gerçek oynanış telemetrisi taşıyor — bu
 * yüzden her test kendi kullanıcı/soru/oturumunu üretir ve SADECE onları siler.
 *
 * Sorular `draft`: oyun yalnızca `active` soruları seçtiği için gerçek bir oyun
 * bunları asla çekemez. question_stats / rejected_answers / accepted_answers
 * satırları soruya cascade bağlı; soru silinince onlar da gider.
 *
 * Kayıt defteri (`created`) modül seviyesinde: vitest her test dosyasını kendi
 * modül bağlamında çalıştırır, dosyalar birbirinin fikstürünü silemez.
 * Kullanan test dosyası `require-local-database`i KENDİ İLK import'u olarak
 * eklemek zorunda (tests/db-test-guard.test.ts denetler).
 */
import "./require-local-database";

import { randomUUID } from "node:crypto";

import { eq, inArray, sql } from "drizzle-orm";
import { vi } from "vitest";

import { normalizeAnswer } from "../../db/normalize";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  locale as localeEnum,
  questionReports,
  questionStats,
  questions,
  rejectedAnswers,
  users,
} from "../../db/schema";
import { db } from "../../lib/db";
import type { QuestionStatus, ReportStatus, ReportType } from "../../lib/moderation-types";

export const RIGHT = "zeytin";
export const WRONG = "zencefil";

const created = {
  userIds: [] as string[],
  sessionIds: [] as number[],
  questionIds: [] as number[],
};

/**
 * Bağlantı havuzunu ısıt. Soğuk havuzda bağlantılar tek tek açılır ve "aynı
 * anda" gönderilen istekler fiilen sıraya girer — yarış testleri eski kodda
 * bile sahte yeşil verir. Isınmış havuzda gerçekten eşzamanlılar.
 */
export async function warmPool(): Promise<void> {
  await Promise.all(Array.from({ length: 10 }, () => db.execute(sql`select 1`)));
}

/**
 * afterEach'te çağrılır. Sıra önemli: game_answers.question_id cascade değil,
 * önce oturum (ve cascade ile cevap satırları) gitmeli.
 */
export async function cleanupFixtures(): Promise<void> {
  // Reports point at both the session and the question, and the session link
  // does not cascade: they have to go before the sessions do.
  if (created.questionIds.length) {
    await db.delete(questionReports).where(inArray(questionReports.questionId, created.questionIds));
  }
  if (created.sessionIds.length) {
    await db.delete(gameSessions).where(inArray(gameSessions.id, created.sessionIds));
  }
  if (created.questionIds.length) {
    await db.delete(questions).where(inArray(questions.id, created.questionIds));
  }
  if (created.userIds.length) {
    await db.delete(users).where(inArray(users.id, created.userIds));
  }
  created.userIds = [];
  created.sessionIds = [];
  created.questionIds = [];
}

export async function createUser(): Promise<string> {
  const id = `answer-test-${randomUUID()}`;
  await db.insert(users).values({ id, email: `${id}@localhost` });
  created.userIds.push(id);
  return id;
}

/** `letter` aynı oturumda tekrar edemez (game_answers (session, letter) unique). */
export type QuestionOverrides = {
  /** Soru havuzunun dili; verilmezse DB varsayılanı ('tr') geçerli olur. */
  locale?: (typeof localeEnum.enumValues)[number];
  /**
   * Varsayılan draft: gerçek oyun bunları asla çekemez. Oyun kurulumunu
   * gerçek route üzerinden deneyen test active vermek zorunda — o an
   * açılmış gerçek bir oyun bu satırları görebilir, o yüzden ölçülü kullan.
   */
  status?: QuestionStatus;
};

export async function createQuestion(
  letter = "z",
  overrides: QuestionOverrides = {},
): Promise<number> {
  const [q] = await db
    .insert(questions)
    .values({
      letter,
      clue: "test ipucu",
      status: overrides.status ?? "draft",
      ...(overrides.locale ? { locale: overrides.locale } : {}),
    })
    .returning({ id: questions.id });
  created.questionIds.push(q.id);

  await db.insert(acceptedAnswers).values({
    questionId: q.id,
    answerText: RIGHT,
    normalizedAnswer: normalizeAnswer(RIGHT),
    isCanonical: true,
  });
  return q.id;
}

export type ReportInput = {
  questionId: number;
  /** The reporter; a fresh user when omitted. */
  userId?: string;
  type?: ReportType;
  status?: ReportStatus;
  note?: string | null;
  userTypedAnswer?: string | null;
  weightAtReport?: number;
  createdAt?: Date;
};

/**
 * A report on a fixture question, with the game session it must belong to.
 * Defaults to a pending `alt_answer_valid` report from a fresh user. The
 * reports go away with the question; the session and user are tracked too.
 */
export async function createReport(
  input: ReportInput,
): Promise<{ reportId: number; userId: string; sessionId: number }> {
  const userId = input.userId ?? (await createUser());

  const [session] = await db.insert(gameSessions).values({ userId }).returning({ id: gameSessions.id });
  created.sessionIds.push(session.id);

  const [report] = await db
    .insert(questionReports)
    .values({
      questionId: input.questionId,
      userId,
      sessionId: session.id,
      type: input.type ?? "alt_answer_valid",
      status: input.status ?? "pending",
      note: input.note ?? null,
      userTypedAnswer: input.userTypedAnswer ?? null,
      weightAtReport: input.weightAtReport ?? 0.5,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning({ id: questionReports.id });

  return { reportId: report.id, userId, sessionId: session.id };
}

export type SessionEntry = { questionId: number; letter: string };

/** Writes the play counters of a fixture question (a row it did not have yet). */
export async function setQuestionStats(
  questionId: number,
  stats: Partial<{
    shown: number;
    correct: number;
    wrong: number;
    passed: number;
    instantPass: number;
  }>,
): Promise<void> {
  await db.insert(questionStats).values({ questionId, ...stats });
}

/** A `rejected_answers` row for a fixture question; `answer` is normalized the way the game does. */
export async function addRejectedAnswer(
  questionId: number,
  answer: string,
  count: number,
): Promise<void> {
  await db
    .insert(rejectedAnswers)
    .values({ questionId, normalizedAnswer: normalizeAnswer(answer), count });
}

/**
 * One player's wrong answer to a question, as the game leaves it: a finished
 * `game_answers` row with the raw text the player typed.
 */
export async function createWrongAnswer(
  questionId: number,
  letter: string,
  submittedAnswer: string,
): Promise<void> {
  const userId = await createUser();
  const sessionId = await createSession(userId, [{ questionId, letter }]);
  await db
    .update(gameAnswers)
    .set({ outcome: "wrong", submittedAnswer })
    .where(eq(gameAnswers.sessionId, sessionId));
}

/** Oyun başında olduğu gibi: her soru için önceden yazılmış `unanswered` satırı. */
export async function createSession(userId: string, entries: SessionEntry[]): Promise<number> {
  const [s] = await db.insert(gameSessions).values({ userId }).returning({ id: gameSessions.id });
  created.sessionIds.push(s.id);
  await db
    .insert(gameAnswers)
    .values(entries.map((e) => ({ sessionId: s.id, questionId: e.questionId, letter: e.letter })));
  return s.id;
}

/** Bir oturum dışarıdan (ör. createGameSession ile) oluşturulduysa temizlik listesine ekler. */
export function trackSession(sessionId: number): void {
  created.sessionIds.push(sessionId);
}

export async function statsFor(questionId: number) {
  const [stats] = await db
    .select()
    .from(questionStats)
    .where(eq(questionStats.questionId, questionId));
  const rejected = await db
    .select()
    .from(rejectedAnswers)
    .where(eq(rejectedAnswers.questionId, questionId));

  return {
    shown: stats?.shown ?? 0,
    correct: stats?.correct ?? 0,
    wrong: stats?.wrong ?? 0,
    passed: stats?.passed ?? 0,
    rejectedTotal: rejected.reduce((sum, r) => sum + r.count, 0),
    /** Satır hiç oluşmadıysa false: "sayaç 0" ile "hiç dokunulmadı" ayrımı. */
    hasRow: stats !== undefined,
  };
}

export const HOUR_MS = 3_600_000;

/**
 * Uygulamanın `Date`ini kaydırır: uygulama ile veritabanı saati arasındaki
 * sapmayı taklit eder. Yalnızca Date sahte (zamanlayıcılar gerçek kalır), yani
 * DB sürücüsü etkilenmez. Testin sonunda `vi.useRealTimers()` çağrılmalı.
 * Süre tek saatten (veritabanı) hesaplanıyorsa sonuç bundan HİÇ etkilenmez.
 */
export function skewAppClock(offsetMs: number): void {
  const realNow = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(realNow + offsetMs);
}

/** Veritabanının şu anki saati (uygulama saatinden bağımsız referans). */
export async function dbNow(): Promise<Date> {
  const result = await db.execute(sql`select now() as now`);
  return new Date((result.rows[0] as { now: string | Date }).now);
}
