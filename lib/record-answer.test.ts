// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { gameAnswers } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  RIGHT,
  statsFor,
  warmPool,
  WRONG,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { recordAnswer } from "./record-answer";

beforeAll(warmPool);
afterEach(cleanupFixtures);

type Fixture = { userId: string; questionId: number; sessionId: number };

async function createFixture(): Promise<Fixture> {
  const userId = await createUser();
  const questionId = await createQuestion("z");
  const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
  return { userId, questionId, sessionId };
}

const submit = (f: Fixture, answer: string) =>
  recordAnswer({ ...f, answer, explicitPass: false });
const pass = (f: Fixture) => recordAnswer({ ...f, answer: "", explicitPass: false });
const times = <T>(n: number, fn: () => Promise<T>) => Promise.all(Array.from({ length: n }, fn));

const counters = async (questionId: number) => {
  const { hasRow: _hasRow, ...counts } = await statsFor(questionId);
  return counts;
};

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
      shown: 1,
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
      shown: 1,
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
    expect(await counters(sequential.questionId)).toMatchObject({ correct: 1, shown: 1 });

    const concurrent = await createFixture();
    const results = await times(8, () => submit(concurrent, RIGHT));
    expect(results.every((r) => r.status === "ok" && r.outcome === "correct")).toBe(true);
    expect(await counters(concurrent.questionId)).toMatchObject({ correct: 1, shown: 1 });
  });

  it("pas, arka arkaya ve aynı anda: passed bir artar", async () => {
    const sequential = await createFixture();
    await pass(sequential);
    await pass(sequential);
    expect(await counters(sequential.questionId)).toMatchObject({ passed: 1, shown: 1 });

    const concurrent = await createFixture();
    const results = await times(8, () => pass(concurrent));
    expect(results.every((r) => r.status === "ok" && r.outcome === "passed")).toBe(true);
    expect(await counters(concurrent.questionId)).toMatchObject({ passed: 1, shown: 1 });
  });

  it("aynı soru farklı oturumlarda gerçekten ayrı olaylardır: her biri sayılır", async () => {
    const first = await createFixture();
    const secondSessionId = await createSession(first.userId, [
      { questionId: first.questionId, letter: "z" },
    ]);
    const second: Fixture = { ...first, sessionId: secondSessionId };

    await submit(first, WRONG);
    await submit(second, WRONG);

    expect(await counters(first.questionId)).toMatchObject({
      shown: 2,
      wrong: 2,
      rejectedTotal: 2,
    });
  });
});

describe("recordAnswer — geçerli akışlar bozulmuyor", () => {
  it("pas geçip sonra doğru cevaplamak: passed 1, correct 1, shown 1", async () => {
    const f = await createFixture();

    await pass(f);
    const answered = await submit(f, RIGHT);

    expect(answered).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(f.questionId)).toMatchObject({
      shown: 1,
      passed: 1,
      correct: 1,
      wrong: 0,
    });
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
    expect(await counters(f.questionId)).toMatchObject({ passed: 1, shown: 1 });
  });

  it("terminal cevaptan sonra gelen her şey yok sayılır", async () => {
    const f = await createFixture();

    await submit(f, RIGHT);
    const afterWrong = await submit(f, WRONG);
    const afterPass = await pass(f);

    expect(afterWrong).toEqual({ status: "ok", outcome: "correct" });
    expect(afterPass).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(f.questionId)).toEqual({
      shown: 1,
      correct: 1,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(f)).outcome).toBe("correct");
  });
});

describe("recordAnswer — shown yalnızca sorunun İLK sonuçlandığı anda artar", () => {
  it("doğrudan cevap: shown 1", async () => {
    const f = await createFixture();

    await submit(f, RIGHT);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, correct: 1 });
  });

  it("doğrudan yanlış cevap: shown 1", async () => {
    const f = await createFixture();

    await submit(f, WRONG);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, wrong: 1 });
  });

  it("pas: shown 1; aynı soru sonradan cevaplanınca shown TEKRAR artmaz", async () => {
    const f = await createFixture();

    await pass(f);
    expect((await counters(f.questionId)).shown).toBe(1);

    await submit(f, WRONG);
    expect(await counters(f.questionId)).toMatchObject({ shown: 1, passed: 1, wrong: 1 });
  });

  it("pas → pas → doğru: shown yine 1", async () => {
    const f = await createFixture();

    await pass(f);
    await pass(f);
    await submit(f, RIGHT);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, passed: 1, correct: 1 });
  });

  it("dokunulmamış soru (hiç sonuçlanmadı) shown artırmaz", async () => {
    const f = await createFixture();

    expect(await statsFor(f.questionId)).toMatchObject({ shown: 0, hasRow: false });
  });

  it("aynı soru iki ayrı oturumda ilk kez sonuçlanırsa her oturum bir kez sayılır", async () => {
    const first = await createFixture();
    const secondSessionId = await createSession(first.userId, [
      { questionId: first.questionId, letter: "z" },
    ]);
    const second: Fixture = { ...first, sessionId: secondSessionId };

    await pass(first);
    await submit(first, RIGHT);
    await submit(second, RIGHT);

    expect((await counters(first.questionId)).shown).toBe(2);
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
      shown: 1,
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
    // Pas mı doğru mu önce kazanırsa kazansın, soru İLK kez tam bir kez sonuçlanır.
    expect(c.shown).toBe(1);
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
      shown: 0,
      correct: 0,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(owner)).outcome).toBe("unanswered");
  });

  it("oturumda olmayan soru için not_found döner", async () => {
    const f = await createFixture();
    const otherQuestionId = await createQuestion("y");

    const result = await recordAnswer({
      ...f,
      questionId: otherQuestionId,
      answer: WRONG,
      explicitPass: false,
    });

    expect(result).toEqual({ status: "not_found" });
  });
});
