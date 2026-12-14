// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { gameAnswers, gameSessions, questionStats } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  dbNow,
  HOUR_MS,
  RIGHT,
  skewAppClock,
  statsFor,
  warmPool,
  WRONG,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { finishGame } from "./finish-game";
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

/**
 * Satırın answered_at'ini, VERİTABANI saatiyle `seconds` saniye öncesine çeker.
 * answered_at artık veritabanı saatiyle yazıldığı için testler "kısa bir süre
 * bekleyip" aradaki farka güvenemez: yerel Docker VM'inin saati zaman zaman
 * geri sarıyor (birkaç yüz ms - ~1 sn), iki işlem arasındaki fark 0'a sabitlenip
 * testi aralıklı kırıyordu. Referansı açıkça kurmak belirleyici olur.
 */
async function backdateAnsweredAt(f: Fixture, seconds: number) {
  await db
    .update(gameAnswers)
    .set({ answeredAt: sql`now() - make_interval(secs => ${seconds})` })
    .where(and(eq(gameAnswers.sessionId, f.sessionId), eq(gameAnswers.questionId, f.questionId)));
}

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
    await backdateAnsweredAt(f, 5);
    const firstPassAt = (await storedRow(f)).answeredAt!;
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

/**
 * Süre TEK saatten gelir: answered_at ve elapsed_ms tamamen veritabanı saatiyle
 * yazılır/hesaplanır. Eskiden answered_at uygulamanın `new Date()`iyle yazılıyor,
 * elapsed_ms `Date.now()` − (DB'nin now()'ıyla yazılmış started_at) idi: iki saat
 * aynı çıkarmada buluşuyordu. Üretimde ikisi aynı makinede olduğu için zararsızdı,
 * DB ayrı bir hosta taşınırsa (ya da yerel Docker'ın ~1 sn kayan saatinde)
 * `avg_answer_ms` sessizce çöp üretirdi.
 *
 * Sapmayı taklit etmek için uygulamanın `Date`ini ±1 saat kaydırırız (yalnızca
 * Date: zamanlayıcılar gerçek kalır, DB sürücüsü etkilenmez). Tek saat
 * kullanılıyorsa sonuç bundan HİÇ etkilenmemeli.
 */
async function avgAnswerMs(questionId: number): Promise<number | null> {
  const [row] = await db
    .select({ avg: questionStats.avgAnswerMs })
    .from(questionStats)
    .where(eq(questionStats.questionId, questionId));
  return row?.avg ?? null;
}

describe("recordAnswer — geçen süre tek saatten (veritabanı) gelir", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["1 saat GERİDE", -HOUR_MS],
    ["1 saat İLERİDE", HOUR_MS],
    ["sapma yok", 0],
  ])("uygulama saati %s olsa da elapsed_ms negatif değil ve küçük", async (_label, offset) => {
    const f = await createFixture();
    skewAppClock(offset);

    await submit(f, WRONG);

    const row = await storedRow(f);
    expect(row.elapsedMs).not.toBeNull();
    expect(row.elapsedMs!).toBeGreaterThanOrEqual(0);
    // Oturum az önce açıldı: gerçek süre saniyeler, ±1 saat değil.
    expect(row.elapsedMs!).toBeLessThan(60_000);
  });

  it.each([
    ["1 saat GERİDE", -HOUR_MS],
    ["1 saat İLERİDE", HOUR_MS],
  ])("uygulama saati %s olsa da answered_at veritabanı saatidir", async (_label, offset) => {
    const f = await createFixture();
    skewAppClock(offset);

    await submit(f, WRONG);
    vi.useRealTimers();

    const row = await storedRow(f);
    const drift = Math.abs(row.answeredAt!.getTime() - (await dbNow()).getTime());
    expect(drift).toBeLessThan(30_000);
  });

  it("pas → cevap: ilk dokunuş oturum başlangıcından, ikincisi pastan itibaren ölçülür; uygulama saatinden bağımsız", async () => {
    const f = await createFixture();
    // Oturum 10 dakika önce başlamış (DB saatiyle): iki referansı ayırt edilebilir kılar.
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '10 minutes'` })
      .where(eq(gameSessions.id, f.sessionId));

    skewAppClock(-HOUR_MS);
    await pass(f);
    vi.useRealTimers();
    const passElapsed = (await storedRow(f)).elapsedMs!;

    // Pas DB saatiyle 5 sn önce olmuş sayılır (bkz. backdateAnsweredAt).
    await backdateAnsweredAt(f, 5);
    skewAppClock(HOUR_MS);
    await submit(f, RIGHT);
    const answerElapsed = (await storedRow(f)).elapsedMs!;

    // İlk dokunuş: referans oturum başlangıcı (~10 dk = 600 sn).
    expect(passElapsed).toBeGreaterThan(590_000);
    expect(passElapsed).toBeLessThan(630_000);
    // İkincisi: referans PASIN answered_at'i (~5 sn), oturum başlangıcı (~10 dk)
    // DEĞİL; ve iki çağrı arasında uygulama saati 2 saat sıçramasına rağmen.
    expect(answerElapsed).toBeGreaterThan(3_000);
    expect(answerElapsed).toBeLessThan(30_000);
  });

  it("veritabanı saati geri sararsa (referans gelecekte) süre 0'a sabitlenir, negatif olmaz", async () => {
    const f = await createFixture();
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() + interval '1 hour'` })
      .where(eq(gameSessions.id, f.sessionId));

    await submit(f, WRONG);

    expect((await storedRow(f)).elapsedMs).toBe(0);
  });

  it("önceki pasın answered_at'i gelecekteyse de süre 0'a sabitlenir", async () => {
    const f = await createFixture();
    await pass(f);
    await db
      .update(gameAnswers)
      .set({ answeredAt: sql`now() + interval '1 hour'` })
      .where(and(eq(gameAnswers.sessionId, f.sessionId), eq(gameAnswers.questionId, f.questionId)));

    await submit(f, RIGHT);

    expect((await storedRow(f)).elapsedMs).toBe(0);
  });

  it("avg_answer_ms DB'nin hesapladığı süreden beslenir; uygulama saati sapsa da çöp üretmez", async () => {
    const first = await createFixture();
    skewAppClock(-HOUR_MS);
    await submit(first, WRONG);
    vi.useRealTimers();

    const firstElapsed = (await storedRow(first)).elapsedMs!;
    expect(firstElapsed).toBeGreaterThanOrEqual(0);
    // İlk çözülen: ortalama tam olarak o sürenin kendisi.
    expect(await avgAnswerMs(first.questionId)).toBe(firstElapsed);

    // Aynı soru başka bir oturumda, bu kez saat İLERİDE: ortalama iki gerçek sürenin ortası.
    const secondSessionId = await createSession(first.userId, [
      { questionId: first.questionId, letter: "z" },
    ]);
    const second: Fixture = { ...first, sessionId: secondSessionId };
    skewAppClock(HOUR_MS);
    await submit(second, WRONG);
    vi.useRealTimers();

    const secondElapsed = (await storedRow(second)).elapsedMs!;
    expect(secondElapsed).toBeGreaterThanOrEqual(0);
    expect(secondElapsed).toBeLessThan(60_000);
    expect(await avgAnswerMs(first.questionId)).toBe(
      Math.round((firstElapsed * 1 + secondElapsed) / 2),
    );
  });

  it("yinelenen (kaybeden) istek süreyi ve answered_at'i değiştirmez", async () => {
    const f = await createFixture();
    await submit(f, WRONG);
    const before = await storedRow(f);

    await sleep(30);
    await submit(f, WRONG);
    const after = await storedRow(f);

    expect(after.elapsedMs).toBe(before.elapsedMs);
    expect(after.answeredAt!.getTime()).toBe(before.answeredAt!.getTime());
  });
});

describe("recordAnswer — ortalama süre eşzamanlı cevaplarda kaybolmaz", () => {
  it("aynı soruya eşzamanlı iki oturumdan cevap: ortalama iki örneğin ortasıdır", async () => {
    const first = await createFixture();
    const secondSessionId = await createSession(first.userId, [
      { questionId: first.questionId, letter: "z" },
    ]);
    const second: Fixture = { ...first, sessionId: secondSessionId };

    // Oturumlar farklı sürelerde başlamış: iki örnek birbirinden açıkça ayrılır.
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '8 seconds'` })
      .where(eq(gameSessions.id, first.sessionId));
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '24 seconds'` })
      .where(eq(gameSessions.id, second.sessionId));

    // Eşzamanlı: ikisi de aynı question_stats satırına yazar. Ortalama
    // okuma-yazma ile JS'te hesaplanırsa ikincisi birincinin örneğini ezer.
    await Promise.all([submit(first, WRONG), submit(second, WRONG)]);

    const firstElapsed = (await storedRow(first)).elapsedMs!;
    const secondElapsed = (await storedRow(second)).elapsedMs!;
    expect(await avgAnswerMs(first.questionId)).toBe(
      Math.round((firstElapsed + secondElapsed) / 2),
    );
  });
});

describe("recordAnswer — bitmiş oturum", () => {
  it("oyun bitince cevap da pas da alınmaz; sayaçlar ve satır değişmez", async () => {
    const f = await createFixture();
    await finishGame({ userId: f.userId, sessionId: f.sessionId });

    expect(await submit(f, RIGHT)).toEqual({ status: "finished" });
    expect(await pass(f)).toEqual({ status: "finished" });

    expect(await counters(f.questionId)).toEqual({
      shown: 0,
      correct: 0,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(f)).outcome).toBe("unanswered");
  });
});

describe("recordAnswer — anında pas sinyali", () => {
  const instantPass = async (questionId: number) => {
    const [row] = await db
      .select({ instantPass: questionStats.instantPass })
      .from(questionStats)
      .where(eq(questionStats.questionId, questionId));
    return row?.instantPass ?? 0;
  };

  it("hemen pas: instant_pass bir artar; ikinci pas tekrar saymaz", async () => {
    const f = await createFixture();

    await pass(f);
    await pass(f);

    expect(await instantPass(f.questionId)).toBe(1);
  });

  it("ipucunu okuyup geç pas geçmek instant_pass saymaz", async () => {
    const f = await createFixture();
    // Oturum DB saatiyle 10 sn önce başlamış: pas "anında" değil.
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '10 seconds'` })
      .where(eq(gameSessions.id, f.sessionId));

    await pass(f);

    expect(await instantPass(f.questionId)).toBe(0);
  });
});
