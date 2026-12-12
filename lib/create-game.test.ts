// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { gameAnswers, gameSessions } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createUser,
  dbNow,
  HOUR_MS,
  skewAppClock,
  statsFor,
  trackSession,
  warmPool,
  WRONG,
} from "../tests/support/db-fixtures";
import { createGameSession } from "./create-game";
import { db } from "./db";
import { finishGame } from "./finish-game";
import { recordAnswer } from "./record-answer";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/** Gerçek bir oyun kurulumu gibi: her harf için bir soru, tek oturum. */
async function startGame(letters: string[] = ["a", "b", "c"]) {
  const userId = await createUser();
  const questionIds = await Promise.all(letters.map((letter) => createQuestion(letter)));
  const sessionId = await createGameSession(
    userId,
    questionIds.map((id, i) => ({ id, letter: letters[i] })),
  );
  trackSession(sessionId);
  return { userId, sessionId, letters, questionIds };
}

const shownOf = async (questionIds: number[]) =>
  Promise.all(questionIds.map(async (id) => (await statsFor(id)).shown));

describe("createGameSession", () => {
  it("her soru için önceden yazılmış, cevapsız bir satır oluşturur", async () => {
    const game = await startGame(["a", "b", "c"]);

    const rows = await db
      .select()
      .from(gameAnswers)
      .where(eq(gameAnswers.sessionId, game.sessionId));

    expect(rows.map((r) => r.letter).sort()).toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.questionId).sort()).toEqual([...game.questionIds].sort());
    expect(rows.every((r) => r.outcome === "unanswered" && r.submittedAnswer === null)).toBe(true);
  });

  it("oturum kullanıcıya bağlı ve henüz bitmemiş", async () => {
    const game = await startGame();

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));

    expect(session.userId).toBe(game.userId);
    expect(session.endedAt).toBeNull();
  });

  it("locale verilmezse oturum 'tr' olur — mevcut çağrılar değişmez", async () => {
    const game = await startGame(["a"]);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));

    expect(session.locale).toBe("tr");
  });

  it("hangi havuzdan kurulduysa oturum o dili saklar", async () => {
    const userId = await createUser();
    const enQuestion = await createQuestion("w", { locale: "en" });

    const sessionId = await createGameSession(userId, [{ id: enQuestion, letter: "w" }], "en");
    trackSession(sessionId);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId));

    expect(session.locale).toBe("en");
  });
});

describe("shown — oyun açıp hiç oynamadan bitirmek hiçbir şey saymaz", () => {
  it("oyun kurulunca hiçbir soru için question_stats satırı bile oluşmaz", async () => {
    const game = await startGame(["a", "b", "c"]);

    for (const questionId of game.questionIds) {
      expect(await statsFor(questionId), `soru ${questionId}`).toMatchObject({
        shown: 0,
        hasRow: false,
      });
    }
  });

  it("hiç oynamadan bitirmek de hiçbir shown artırmaz", async () => {
    const game = await startGame(["a", "b", "c"]);

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;

    expect(finished.result).toMatchObject({ correctCount: 0, wrongCount: 0, passCount: 0 });
    expect(finished.result.answerKey.map((k) => [k.letter, k.outcome])).toEqual([
      ["a", "unanswered"],
      ["b", "unanswered"],
      ["c", "unanswered"],
    ]);

    for (const questionId of game.questionIds) {
      expect(await statsFor(questionId), `soru ${questionId}`).toMatchObject({
        shown: 0,
        hasRow: false,
      });
    }
  });

  it("yalnızca gerçekten sonuçlanan harfler gösterilmiş sayılır; ulaşılmayan sayılmaz", async () => {
    const game = await startGame(["a", "b", "c"]);
    const [qa, qb] = game.questionIds;

    await recordAnswer({
      userId: game.userId,
      sessionId: game.sessionId,
      questionId: qa,
      answer: WRONG,
      explicitPass: false,
    });
    await recordAnswer({
      userId: game.userId,
      sessionId: game.sessionId,
      questionId: qb,
      answer: "",
      explicitPass: false,
    });
    // "c" harfine hiç ulaşılmadı.

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    expect(finished.status).toBe("ok");

    expect(await shownOf(game.questionIds)).toEqual([1, 1, 0]);
  });

  it("oyunu iki kez bitirmek shown'ı değiştirmez", async () => {
    const game = await startGame(["a", "b"]);
    await recordAnswer({
      userId: game.userId,
      sessionId: game.sessionId,
      questionId: game.questionIds[0],
      answer: WRONG,
      explicitPass: false,
    });

    await finishGame({ userId: game.userId, sessionId: game.sessionId });
    await finishGame({ userId: game.userId, sessionId: game.sessionId });

    expect(await shownOf(game.questionIds)).toEqual([1, 0]);
  });
});

describe("finishGame — route'tan taşınırken davranış korundu", () => {
  it("sonuçları game_sessions'a yazar ve oturumu kapatır", async () => {
    const game = await startGame(["a", "b", "c"]);
    const [qa, qb] = game.questionIds;
    const play = (questionId: number, answer: string) =>
      recordAnswer({
        userId: game.userId,
        sessionId: game.sessionId,
        questionId,
        answer,
        explicitPass: false,
      });

    await play(qa, WRONG);
    await play(qb, "");

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;

    expect(finished.result.sessionId).toBe(game.sessionId);
    expect(finished.result).toMatchObject({ correctCount: 0, wrongCount: 1, passCount: 1 });
    // Süre tek saatten (veritabanı) geldiği için tam sayı ve negatif olamaz.
    expect(Number.isInteger(finished.result.durationSeconds)).toBe(true);
    expect(finished.result.durationSeconds).toBeGreaterThanOrEqual(0);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));
    expect(session.endedAt).not.toBeNull();
    expect(session).toMatchObject({ correctCount: 0, wrongCount: 1, passCount: 1 });
    expect(session.durationSeconds).toBe(finished.result.durationSeconds);
  });

  it("başkasının oturumunu bitiremez ve cevap anahtarını okuyamaz", async () => {
    const game = await startGame(["a"]);
    const intruderId = await createUser();

    const result = await finishGame({ userId: intruderId, sessionId: game.sessionId });

    expect(result).toEqual({ status: "forbidden" });
    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));
    expect(session.endedAt).toBeNull();
  });

  it("olmayan oturum için not_found döner", async () => {
    const userId = await createUser();

    expect(await finishGame({ userId, sessionId: 2147483647 })).toEqual({ status: "not_found" });
  });
});

describe("finishGame — süre tek saatten (veritabanı) gelir", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Oturumu, veritabanı saatiyle `seconds` saniye önce başlamış yapar. */
  async function backdateStart(sessionId: number, seconds: number) {
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - make_interval(secs => ${seconds})` })
      .where(eq(gameSessions.id, sessionId));
  }

  const storedSession = async (sessionId: number) =>
    (await db.select().from(gameSessions).where(eq(gameSessions.id, sessionId)))[0];

  it.each([
    ["1 saat GERİDE", -HOUR_MS],
    ["1 saat İLERİDE", HOUR_MS],
    ["sapma yok", 0],
  ])("uygulama saati %s olsa da durationSeconds negatif değil ve küçük; saklananla birebir aynı", async (_label, offset) => {
    const game = await startGame(["a"]);
    skewAppClock(offset);

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    vi.useRealTimers();

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    const { durationSeconds } = finished.result;

    expect(Number.isInteger(durationSeconds)).toBe(true);
    expect(durationSeconds).toBeGreaterThanOrEqual(0);
    // Oyun az önce açıldı: gerçek süre saniyeler, ±3600 değil.
    expect(durationSeconds).toBeLessThan(60);
    // toBe: eskiden Math.round(-0.3) === -0 çıkıp Object.is ile 0'dan ayrılıyordu.
    expect((await storedSession(game.sessionId)).durationSeconds).toBe(durationSeconds);
  });

  it.each([
    ["1 saat GERİDE", -HOUR_MS],
    ["1 saat İLERİDE", HOUR_MS],
  ])("uygulama saati %s olsa da ended_at veritabanı saatidir", async (_label, offset) => {
    const game = await startGame(["a"]);
    skewAppClock(offset);

    await finishGame({ userId: game.userId, sessionId: game.sessionId });
    vi.useRealTimers();

    const session = await storedSession(game.sessionId);
    const drift = Math.abs(session.endedAt!.getTime() - (await dbNow()).getTime());
    expect(drift).toBeLessThan(30_000);
  });

  it.each([
    ["1 saat GERİDE", -HOUR_MS],
    ["1 saat İLERİDE", HOUR_MS],
  ])("gerçek süreyi (DB'de 90 sn önce başlayan oyun) uygulama saati %s olsa da doğru ölçer", async (_label, offset) => {
    const game = await startGame(["a"]);
    await backdateStart(game.sessionId, 90);
    skewAppClock(offset);

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    vi.useRealTimers();

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    expect(finished.result.durationSeconds).toBeGreaterThanOrEqual(90);
    expect(finished.result.durationSeconds).toBeLessThan(95);
  });

  it("başlangıç gelecekteyse (DB saati geri sarmış) süre 0'a sabitlenir; negatif ya da -0 olmaz", async () => {
    const game = await startGame(["a"]);
    await backdateStart(game.sessionId, -3600); // 1 saat GELECEKTE

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    expect(Object.is(finished.result.durationSeconds, 0)).toBe(true);
    expect((await storedSession(game.sessionId)).durationSeconds).toBe(0);
  });
});
