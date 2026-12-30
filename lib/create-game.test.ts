// Touches the DB: refuses to run unless the target is local and NODE_ENV !== "production".
// Must precede the first import that touches the DB (see tests/db-test-guard.test.ts).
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

/** Simulates real game setup: one question per letter, one session. */
async function startGame(letters: string[] = ["a", "b", "c"]) {
  const userId = await createUser();
  const questionIds = await Promise.all(letters.map((letter) => createQuestion(letter)));
  const { sessionId } = await createGameSession(
    userId,
    questionIds.map((id, i) => ({ id, letter: letters[i] })),
  );
  trackSession(sessionId);
  return { userId, sessionId, letters, questionIds };
}

const shownOf = async (questionIds: number[]) =>
  Promise.all(questionIds.map(async (id) => (await statsFor(id)).shown));

describe("createGameSession", () => {
  it("creates one pre-inserted unanswered row per question", async () => {
    const game = await startGame(["a", "b", "c"]);

    const rows = await db
      .select()
      .from(gameAnswers)
      .where(eq(gameAnswers.sessionId, game.sessionId));

    expect(rows.map((r) => r.letter).sort()).toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.questionId).sort()).toEqual([...game.questionIds].sort());
    expect(rows.every((r) => r.outcome === "unanswered" && r.submittedAnswer === null)).toBe(true);
  });

  it("links the session to the user with endedAt=null", async () => {
    const game = await startGame();

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));

    expect(session.userId).toBe(game.userId);
    expect(session.endedAt).toBeNull();
  });

  it("defaults locale to 'tr' when omitted", async () => {
    const game = await startGame(["a"]);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.sessionId));

    expect(session.locale).toBe("tr");
  });

  it("stores the locale of the selected question pool", async () => {
    const userId = await createUser();
    const enQuestion = await createQuestion("w", { locale: "en" });

    const { sessionId } = await createGameSession(userId, [{ id: enQuestion, letter: "w" }], "en");
    trackSession(sessionId);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId));

    expect(session.locale).toBe("en");
  });
});

describe("shown — opening and finishing without playing increments nothing", () => {
  it("creates no question_stats row on game creation", async () => {
    const game = await startGame(["a", "b", "c"]);

    for (const questionId of game.questionIds) {
      expect(await statsFor(questionId), `question ${questionId}`).toMatchObject({
        shown: 0,
        hasRow: false,
      });
    }
  });

  it("increments no shown counters when finished without playing", async () => {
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
      expect(await statsFor(questionId), `question ${questionId}`).toMatchObject({
        shown: 0,
        hasRow: false,
      });
    }
  });

  it("marks only resolved letters as shown; unreached letters do not count", async () => {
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
    // Letter "c" was never reached.

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    expect(finished.status).toBe("ok");

    expect(await shownOf(game.questionIds)).toEqual([1, 1, 0]);
  });

  it("does not change shown when finishGame is called twice", async () => {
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

describe("finishGame — session closing and ownership", () => {
  it("writes summary to game_sessions and closes the session", async () => {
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

  it("cannot finish another player's session or read its answer key", async () => {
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

  it("returns not_found for a missing session", async () => {
    const userId = await createUser();

    expect(await finishGame({ userId, sessionId: 2147483647 })).toEqual({ status: "not_found" });
  });
});

describe("finishGame — duration uses a single clock (database)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Sets the session's startedAt to `seconds` ago on the DB clock. */
  async function backdateStart(sessionId: number, seconds: number) {
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - make_interval(secs => ${seconds})` })
      .where(eq(gameSessions.id, sessionId));
  }

  const storedSession = async (sessionId: number) =>
    (await db.select().from(gameSessions).where(eq(gameSessions.id, sessionId)))[0];

  it.each([
    ["1h BEHIND", -HOUR_MS],
    ["1h AHEAD", HOUR_MS],
    ["no skew", 0],
  ])("durationSeconds is non-negative, small, and matches stored value even when app clock is %s", async (_label, offset) => {
    const game = await startGame(["a"]);
    skewAppClock(offset);

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    vi.useRealTimers();

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    const { durationSeconds } = finished.result;

    expect(Number.isInteger(durationSeconds)).toBe(true);
    expect(durationSeconds).toBeGreaterThanOrEqual(0);
    expect(durationSeconds).toBeLessThan(60);
    expect((await storedSession(game.sessionId)).durationSeconds).toBe(durationSeconds);
  });

  it.each([
    ["1h BEHIND", -HOUR_MS],
    ["1h AHEAD", HOUR_MS],
  ])("endedAt uses DB clock even when app clock is %s", async (_label, offset) => {
    const game = await startGame(["a"]);
    skewAppClock(offset);

    await finishGame({ userId: game.userId, sessionId: game.sessionId });
    vi.useRealTimers();

    const session = await storedSession(game.sessionId);
    const drift = Math.abs(session.endedAt!.getTime() - (await dbNow()).getTime());
    expect(drift).toBeLessThan(30_000);
  });

  it.each([
    ["1h BEHIND", -HOUR_MS],
    ["1h AHEAD", HOUR_MS],
  ])("measures real elapsed duration (90s ago on DB) even when app clock is %s", async (_label, offset) => {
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

  it("if startedAt is in the future (DB clock stepped back), duration is clamped to 0, never negative or -0", async () => {
    const game = await startGame(["a"]);
    await backdateStart(game.sessionId, -3600); // 1 hour in the future

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    expect(Object.is(finished.result.durationSeconds, 0)).toBe(true);
    expect((await storedSession(game.sessionId)).durationSeconds).toBe(0);
  });

  it("caps durationSeconds at 300 when startedAt is older than the round duration", async () => {
    const game = await startGame(["a"]);
    await backdateStart(game.sessionId, 600);

    const finished = await finishGame({ userId: game.userId, sessionId: game.sessionId });

    expect(finished.status).toBe("ok");
    if (finished.status !== "ok") return;
    expect(finished.result.durationSeconds).toBe(300);
    expect((await storedSession(game.sessionId)).durationSeconds).toBe(300);
  });

  it("is idempotent: calling finishGame twice preserves the original endedAt and durationSeconds", async () => {
    const game = await startGame(["a"]);
    await backdateStart(game.sessionId, 42);

    const first = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    const sessionAfterFirst = await storedSession(game.sessionId);

    // Move startedAt further back so a non-idempotent second call would recompute a different duration.
    await backdateStart(game.sessionId, 200);

    const second = await finishGame({ userId: game.userId, sessionId: game.sessionId });
    expect(second.status).toBe("ok");
    if (second.status !== "ok") return;
    const sessionAfterSecond = await storedSession(game.sessionId);

    expect(second.result.durationSeconds).toBe(first.result.durationSeconds);
    expect(sessionAfterSecond.durationSeconds).toBe(sessionAfterFirst.durationSeconds);
    expect(sessionAfterSecond.endedAt?.getTime()).toBe(sessionAfterFirst.endedAt?.getTime());
  });
});
