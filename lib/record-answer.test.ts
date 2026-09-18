// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { randomUUID } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionStats,
  questions,
  rejectedAnswers,
  users,
} from "../db/schema";
import { db } from "./db";
import { recordAnswer } from "./record-answer";

/**
 * Bu testler GERÇEK geliştirme veritabanına yazar (dev-login testleri gibi) ve
 * o veritabanı gerçek oynanış telemetrisi taşıyor — bu yüzden her test kendi
 * tek kullanımlık kullanıcı/soru/oturumunu üretir ve SADECE onları siler.
 * Soru `draft`: oyun yalnızca `active` soruları seçtiği için gerçek bir oyun
 * bu soruyu asla çekemez. question_stats / rejected_answers satırları soruya
 * cascade bağlı; soru silinince onlar da gider.
 */
const created = {
  userIds: [] as string[],
  sessionIds: [] as number[],
  questionIds: [] as number[],
};

beforeAll(async () => {
  // Bağlantı havuzunu ısıt. Soğuk havuzda bağlantılar tek tek açılır ve
  // "aynı anda" gönderilen istekler fiilen sıraya girer — yarış testleri
  // eski kodda bile sahte yeşil verir. Isınmış havuzda gerçekten eşzamanlılar.
  await Promise.all(Array.from({ length: 10 }, () => db.execute(sql`select 1`)));
});

afterEach(async () => {
  // Sıra önemli: game_answers.question_id cascade değil, önce oturum (ve
  // cascade ile cevap satırları) gitmeli.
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
});

const RIGHT = "zeytin";
const WRONG = "zencefil";

async function createUser(): Promise<string> {
  const id = `answer-test-${randomUUID()}`;
  await db.insert(users).values({ id, email: `${id}@localhost` });
  created.userIds.push(id);
  return id;
}

async function createQuestion(): Promise<number> {
  const [q] = await db
    .insert(questions)
    .values({ letter: "z", clue: "test ipucu", status: "draft" })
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

async function createSession(userId: string, questionId: number): Promise<number> {
  const [s] = await db.insert(gameSessions).values({ userId }).returning({ id: gameSessions.id });
  created.sessionIds.push(s.id);
  await db.insert(gameAnswers).values({ sessionId: s.id, questionId, letter: "z" });
  return s.id;
}

type Fixture = { userId: string; questionId: number; sessionId: number };

async function createFixture(): Promise<Fixture> {
  const userId = await createUser();
  const questionId = await createQuestion();
  const sessionId = await createSession(userId, questionId);
  return { userId, questionId, sessionId };
}

const submit = (f: Fixture, answer: string) =>
  recordAnswer({ ...f, answer, explicitPass: false });
const pass = (f: Fixture) => recordAnswer({ ...f, answer: "", explicitPass: false });
const times = <T>(n: number, fn: () => Promise<T>) => Promise.all(Array.from({ length: n }, fn));

async function counters(questionId: number) {
  const [stats] = await db
    .select()
    .from(questionStats)
    .where(eq(questionStats.questionId, questionId));
  const rejected = await db
    .select()
    .from(rejectedAnswers)
    .where(eq(rejectedAnswers.questionId, questionId));

  return {
    correct: stats?.correct ?? 0,
    wrong: stats?.wrong ?? 0,
    passed: stats?.passed ?? 0,
    rejectedTotal: rejected.reduce((sum, r) => sum + r.count, 0),
  };
}

async function storedRow(f: Fixture) {
  const [row] = await db
    .select()
    .from(gameAnswers)
    .where(and(eq(gameAnswers.sessionId, f.sessionId), eq(gameAnswers.questionId, f.questionId)));
  return row;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("recordAnswer — aynı cevabı iki kez göndermek sayaçları bir artırır", () => {
  it("yanlış cevap, arka arkaya: wrong ve rejected_answers birer artar", async () => {
    const f = await createFixture();

    const first = await submit(f, WRONG);
    const second = await submit(f, WRONG);

    expect(first).toEqual({ status: "ok", outcome: "wrong" });
    expect(second).toEqual({ status: "ok", outcome: "wrong" });
    expect(await counters(f.questionId)).toEqual({
      correct: 0,
      wrong: 1,
      passed: 0,
      rejectedTotal: 1,
    });
  });

  it("yanlış cevap, aynı anda (yarış): wrong ve rejected_answers yine birer artar", async () => {
    const f = await createFixture();

    const results = await times(8, () => submit(f, WRONG));

    expect(results.every((r) => r.status === "ok" && r.outcome === "wrong")).toBe(true);
    expect(await counters(f.questionId)).toEqual({
      correct: 0,
      wrong: 1,
      passed: 0,
      rejectedTotal: 1,
    });
  });

  it("doğru cevap, arka arkaya ve aynı anda: correct bir artar", async () => {
    const sequential = await createFixture();
    await submit(sequential, RIGHT);
    await submit(sequential, RIGHT);
    expect((await counters(sequential.questionId)).correct).toBe(1);

    const concurrent = await createFixture();
    const results = await times(8, () => submit(concurrent, RIGHT));
    expect(results.every((r) => r.status === "ok" && r.outcome === "correct")).toBe(true);
    expect((await counters(concurrent.questionId)).correct).toBe(1);
  });

  it("pas, arka arkaya ve aynı anda: passed bir artar", async () => {
    const sequential = await createFixture();
    await pass(sequential);
    await pass(sequential);
    expect((await counters(sequential.questionId)).passed).toBe(1);

    const concurrent = await createFixture();
    const results = await times(8, () => pass(concurrent));
    expect(results.every((r) => r.status === "ok" && r.outcome === "passed")).toBe(true);
    expect((await counters(concurrent.questionId)).passed).toBe(1);
  });

  it("aynı soru farklı oturumlarda gerçekten ayrı olaylardır: her biri sayılır", async () => {
    const first = await createFixture();
    const secondSessionId = await createSession(first.userId, first.questionId);
    const second: Fixture = { ...first, sessionId: secondSessionId };

    await submit(first, WRONG);
    await submit(second, WRONG);

    expect(await counters(first.questionId)).toMatchObject({ wrong: 2, rejectedTotal: 2 });
  });
});

describe("recordAnswer — geçerli akışlar bozulmuyor", () => {
  it("pas geçip sonra doğru cevaplamak: passed 1, correct 1", async () => {
    const f = await createFixture();

    await pass(f);
    const answered = await submit(f, RIGHT);

    expect(answered).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(f.questionId)).toMatchObject({ passed: 1, correct: 1, wrong: 0 });
    expect((await storedRow(f)).outcome).toBe("correct");
  });

  it("aynı harfi ikinci turda yeniden pas geçmek passed'ı ikinci kez saymaz ama satırı günceller", async () => {
    const f = await createFixture();

    await pass(f);
    const firstPassAt = (await storedRow(f)).answeredAt!;
    await sleep(20);
    const again = await pass(f);
    const row = await storedRow(f);

    expect(again).toEqual({ status: "ok", outcome: "passed" });
    expect(row.outcome).toBe("passed");
    // answered_at, sonradan gelen cevabın elapsed_ms ölçümünün referansı:
    // yeniden pas onu ileri taşımaya devam ediyor.
    expect(row.answeredAt!.getTime()).toBeGreaterThan(firstPassAt.getTime());
    expect((await counters(f.questionId)).passed).toBe(1);
  });

  it("terminal cevaptan sonra gelen her şey yok sayılır", async () => {
    const f = await createFixture();

    await submit(f, RIGHT);
    const afterWrong = await submit(f, WRONG);
    const afterPass = await pass(f);

    expect(afterWrong).toEqual({ status: "ok", outcome: "correct" });
    expect(afterPass).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(f.questionId)).toEqual({
      correct: 1,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(f)).outcome).toBe("correct");
  });
});

describe("recordAnswer — aynı anda gelen FARKLI istekler tutarlı kalır", () => {
  it("doğru ve yanlış yarışırsa tek bir sonuç kazanır, sayaçlar ve yanıtlar ona uyar", async () => {
    const f = await createFixture();

    const results = await Promise.all([
      ...Array.from({ length: 4 }, () => submit(f, RIGHT)),
      ...Array.from({ length: 4 }, () => submit(f, WRONG)),
    ]);

    const stored = (await storedRow(f)).outcome;
    expect(["correct", "wrong"]).toContain(stored);

    // Kaybeden istek kendi hesapladığını değil, gerçekten saklananı bildirir.
    expect(results.every((r) => r.status === "ok" && r.outcome === stored)).toBe(true);
    expect(await counters(f.questionId)).toEqual({
      correct: stored === "correct" ? 1 : 0,
      wrong: stored === "wrong" ? 1 : 0,
      passed: 0,
      rejectedTotal: stored === "wrong" ? 1 : 0,
    });
  });

  it("pas ile doğru cevap yarışırsa doğru cevap terminal kalır, pas onu geri almaz", async () => {
    const f = await createFixture();

    await Promise.all([...Array.from({ length: 3 }, () => pass(f)), submit(f, RIGHT)]);

    // Doğru cevap her durumda kazanır (pas terminal olamaz); geç kalan bir pas
    // eski durumu okuyup üstüne "passed" yazmamalı.
    expect((await storedRow(f)).outcome).toBe("correct");
    const c = await counters(f.questionId);
    expect(c.correct).toBe(1);
    expect(c.wrong).toBe(0);
    expect(c.passed).toBeLessThanOrEqual(1);
  });
});

describe("recordAnswer — sahiplik ve bulunamayan satır", () => {
  it("başkasının oturumuna cevap yazılamaz, hiçbir sayaç artmaz", async () => {
    const owner = await createFixture();
    const intruderId = await createUser();

    const result = await recordAnswer({
      userId: intruderId,
      sessionId: owner.sessionId,
      questionId: owner.questionId,
      answer: WRONG,
      explicitPass: false,
    });

    expect(result).toEqual({ status: "forbidden" });
    expect(await counters(owner.questionId)).toEqual({
      correct: 0,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(owner)).outcome).toBe("unanswered");
  });

  it("oturumda olmayan soru için not_found döner", async () => {
    const f = await createFixture();
    const otherQuestionId = await createQuestion();

    const result = await recordAnswer({
      ...f,
      questionId: otherQuestionId,
      answer: WRONG,
      explicitPass: false,
    });

    expect(result).toEqual({ status: "not_found" });
  });
});
