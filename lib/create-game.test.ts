// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { gameAnswers, gameSessions } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createUser,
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
    // Süre iki farklı saatin farkı: başlangıç veritabanının now()'ı, bitiş
    // uygulamanın Date'i. Yerel Docker'da bu saatler ~1 sn kayabilir, yani işaretine
    // güvenilmez (anında biten oyun -1 çıkabilir). Yalnızca tam sayı olduğu ve
    // döndürülenin saklananla aynı olduğu denetlenir.
    expect(Number.isInteger(finished.result.durationSeconds)).toBe(true);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));
    expect(session.endedAt).not.toBeNull();
    expect(session).toMatchObject({ correctCount: 0, wrongCount: 1, passCount: 1 });
    // toBe değil: Math.round(-0.3) === -0 ve Object.is(0, -0) false — veritabanı sade
    // 0 saklar. toBeCloseTo(_, 0) tam sayılar için birebir eşitlik, ±0'ı ayırmaz.
    expect(session.durationSeconds).toBeCloseTo(finished.result.durationSeconds, 0);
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
