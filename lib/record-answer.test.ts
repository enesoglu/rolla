// Touches the DB: refuses to run unless the target is local and NODE_ENV !== "production".
// Must precede the first import that touches the DB (see tests/db-test-guard.test.ts).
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
import { GAME_DURATION_MS } from "./countdown";
import { db } from "./db";
import { finishGame } from "./finish-game";
import { recordAnswer, SERVER_GAME_GRACE_MS } from "./record-answer";
import { findRunningGame } from "./running-game";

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
 * Backdates the row's `answered_at` by `seconds` on the DATABASE clock so tests
 * do not rely on wall-clock sleeps (local Docker VM clocks can step backward).
 */
async function backdateAnsweredAt(f: Fixture, seconds: number) {
  await db
    .update(gameAnswers)
    .set({ answeredAt: sql`now() - make_interval(secs => ${seconds})` })
    .where(and(eq(gameAnswers.sessionId, f.sessionId), eq(gameAnswers.questionId, f.questionId)));
}

describe("recordAnswer — submitting the same answer twice increments counters once", () => {
  it("wrong answer sequentially: increments wrong and rejected_answers once", async () => {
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

  it("wrong answer concurrently: increments wrong and rejected_answers once", async () => {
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

  it("correct answer sequentially and concurrently: increments correct once", async () => {
    const sequential = await createFixture();
    await submit(sequential, RIGHT);
    await submit(sequential, RIGHT);
    expect(await counters(sequential.questionId)).toMatchObject({ correct: 1, shown: 1 });

    const concurrent = await createFixture();
    const results = await times(8, () => submit(concurrent, RIGHT));
    expect(results.every((r) => r.status === "ok" && r.outcome === "correct")).toBe(true);
    expect(await counters(concurrent.questionId)).toMatchObject({ correct: 1, shown: 1 });
  });

  it("pass sequentially and concurrently: increments passed once", async () => {
    const sequential = await createFixture();
    await pass(sequential);
    await pass(sequential);
    expect(await counters(sequential.questionId)).toMatchObject({ passed: 1, shown: 1 });

    const concurrent = await createFixture();
    const results = await times(8, () => pass(concurrent));
    expect(results.every((r) => r.status === "ok" && r.outcome === "passed")).toBe(true);
    expect(await counters(concurrent.questionId)).toMatchObject({ passed: 1, shown: 1 });
  });

  it("same question in different sessions counts once per session", async () => {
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

describe("recordAnswer — valid flows", () => {
  it("enforces alphabet order across passes, retries and wrapping", async () => {
    const userId = await createUser();
    const bId = await createQuestion("b");
    const aId = await createQuestion("a");
    const sessionId = await createSession(userId, [
      { questionId: bId, letter: "b" },
      { questionId: aId, letter: "a" },
    ]);
    const a = { userId, sessionId, questionId: aId };
    const b = { userId, sessionId, questionId: bId };

    expect(await submit(b, RIGHT)).toEqual({ status: "out_of_turn" });
    expect(await storedRow(b)).toMatchObject({ outcome: "unanswered", answeredAt: null });
    expect(await statsFor(bId)).toMatchObject({ hasRow: false, rejectedTotal: 0 });

    expect(await pass(a)).toEqual({ status: "ok", outcome: "passed" });
    // Simulate the database clock stepping back before B is submitted.
    await backdateAnsweredAt(a, -5);
    const firstPassAt = (await storedRow(a)).answeredAt;
    expect(await pass(a)).toEqual({ status: "ok", outcome: "passed" });
    expect((await storedRow(a)).answeredAt).toEqual(firstPassAt);
    expect(await submit(a, RIGHT)).toEqual({ status: "out_of_turn" });

    expect(await submit(b, RIGHT)).toEqual({ status: "ok", outcome: "correct" });
    expect(await findRunningGame({ userId, guestKeyHash: null }, "tr")).toMatchObject({
      lastLetter: "b",
    });
    expect(await submit(b, RIGHT)).toEqual({ status: "ok", outcome: "correct" });
    expect(await submit(a, RIGHT)).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(aId)).toMatchObject({ shown: 1, passed: 1, correct: 1 });
    expect(await counters(bId)).toMatchObject({ shown: 1, correct: 1 });
  });

  it("pass then correct answer: passed 1, correct 1, shown 1", async () => {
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

  it("re-passing on a second lap updates answeredAt without recounting passed", async () => {
    const f = await createFixture();

    await pass(f);
    await backdateAnsweredAt(f, 5);
    const firstPassAt = (await storedRow(f)).answeredAt!;
    const again = await pass(f);
    const row = await storedRow(f);

    expect(again).toEqual({ status: "ok", outcome: "passed" });
    expect(row.outcome).toBe("passed");
    expect(row.answeredAt!.getTime()).toBeGreaterThan(firstPassAt.getTime());
    expect(await counters(f.questionId)).toMatchObject({ passed: 1, shown: 1 });
  });

  it("anything sent after a terminal answer is ignored", async () => {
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

describe("recordAnswer — shown increments only on the FIRST resolution in a session", () => {
  it("direct correct answer: shown 1", async () => {
    const f = await createFixture();

    await submit(f, RIGHT);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, correct: 1 });
  });

  it("direct wrong answer: shown 1", async () => {
    const f = await createFixture();

    await submit(f, WRONG);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, wrong: 1 });
  });

  it("pass: shown 1; answering later does not increment shown again", async () => {
    const f = await createFixture();

    await pass(f);
    expect((await counters(f.questionId)).shown).toBe(1);

    await submit(f, WRONG);
    expect(await counters(f.questionId)).toMatchObject({ shown: 1, passed: 1, wrong: 1 });
  });

  it("pass -> pass -> correct: shown stays 1", async () => {
    const f = await createFixture();

    await pass(f);
    await pass(f);
    await submit(f, RIGHT);

    expect(await counters(f.questionId)).toMatchObject({ shown: 1, passed: 1, correct: 1 });
  });

  it("untouched question does not increment shown", async () => {
    const f = await createFixture();

    expect(await statsFor(f.questionId)).toMatchObject({ shown: 0, hasRow: false });
  });

  it("same question in two sessions increments shown once per session", async () => {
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

describe("recordAnswer — concurrent DIFFERENT requests stay consistent", () => {
  it("concurrent right and wrong race picks one winner and aligns counters and responses", async () => {
    const f = await createFixture();

    const results = await Promise.all([
      ...Array.from({ length: 4 }, () => submit(f, RIGHT)),
      ...Array.from({ length: 4 }, () => submit(f, WRONG)),
    ]);

    const stored = (await storedRow(f)).outcome;
    expect(["correct", "wrong"]).toContain(stored);

    // Losing requests report the actually stored outcome.
    expect(results.every((r) => r.status === "ok" && r.outcome === stored)).toBe(true);
    expect(await counters(f.questionId)).toEqual({
      shown: 1,
      correct: stored === "correct" ? 1 : 0,
      wrong: stored === "wrong" ? 1 : 0,
      passed: 0,
      rejectedTotal: stored === "wrong" ? 1 : 0,
    });
  });

  it("concurrent pass and right answer race keeps right answer terminal", async () => {
    const f = await createFixture();

    await Promise.all([...Array.from({ length: 3 }, () => pass(f)), submit(f, RIGHT)]);

    expect((await storedRow(f)).outcome).toBe("correct");
    const c = await counters(f.questionId);
    expect(c.correct).toBe(1);
    expect(c.wrong).toBe(0);
    expect(c.passed).toBeLessThanOrEqual(1);
    expect(c.shown).toBe(1);
  });
});

describe("recordAnswer — ownership and missing row", () => {
  it("forbids writing to another player's session without touching counters", async () => {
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

  it("returns not_found for a question not in the session", async () => {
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
 * Elapsed time uses a SINGLE clock (the database): `answered_at` and
 * `elapsed_ms` are computed on the DB server, unaffected by app clock skew.
 */
async function avgAnswerMs(questionId: number): Promise<number | null> {
  const [row] = await db
    .select({ avg: questionStats.avgAnswerMs })
    .from(questionStats)
    .where(eq(questionStats.questionId, questionId));
  return row?.avg ?? null;
}

describe("recordAnswer — elapsed time uses a single clock (database)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["1h BEHIND", -HOUR_MS],
    ["1h AHEAD", HOUR_MS],
    ["no skew", 0],
  ])("elapsed_ms is non-negative and small even when app clock is %s", async (_label, offset) => {
    const f = await createFixture();
    skewAppClock(offset);

    await submit(f, WRONG);

    const row = await storedRow(f);
    expect(row.elapsedMs).not.toBeNull();
    expect(row.elapsedMs!).toBeGreaterThanOrEqual(0);
    expect(row.elapsedMs!).toBeLessThan(60_000);
  });

  it.each([
    ["1h BEHIND", -HOUR_MS],
    ["1h AHEAD", HOUR_MS],
  ])("answered_at uses the DB clock even when app clock is %s", async (_label, offset) => {
    const f = await createFixture();
    skewAppClock(offset);

    await submit(f, WRONG);
    vi.useRealTimers();

    const row = await storedRow(f);
    const drift = Math.abs(row.answeredAt!.getTime() - (await dbNow()).getTime());
    expect(drift).toBeLessThan(30_000);
  });

  it("pass -> answer: first touch is measured from session start, second from pass, independent of app clock", async () => {
    const f = await createFixture();
    // Session started 1 minute ago (DB clock) so the two references are clearly distinct
    // while still within the round duration.
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '1 minute'` })
      .where(eq(gameSessions.id, f.sessionId));

    skewAppClock(-HOUR_MS);
    await pass(f);
    vi.useRealTimers();
    const passElapsed = (await storedRow(f)).elapsedMs!;

    // Pass is backdated 5 seconds on the DB clock (see backdateAnsweredAt).
    await backdateAnsweredAt(f, 5);
    skewAppClock(HOUR_MS);
    await submit(f, RIGHT);
    const answerElapsed = (await storedRow(f)).elapsedMs!;

    // First touch: measured from session start (~1 min = 60s).
    expect(passElapsed).toBeGreaterThan(50_000);
    expect(passElapsed).toBeLessThan(90_000);
    // Second touch: measured from the pass's answered_at (~5s), not session start (~60s),
    // even though the app clock jumped 2 hours between calls.
    expect(answerElapsed).toBeGreaterThan(3_000);
    expect(answerElapsed).toBeLessThan(30_000);
  });

  it("clamps elapsed_ms to 0 if DB clock stepped back (reference in the future)", async () => {
    const f = await createFixture();
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() + interval '1 hour'` })
      .where(eq(gameSessions.id, f.sessionId));

    await submit(f, WRONG);

    expect((await storedRow(f)).elapsedMs).toBe(0);
  });

  it("clamps elapsed_ms to 0 if prior pass answered_at is in the future", async () => {
    const f = await createFixture();
    await pass(f);
    await db
      .update(gameAnswers)
      .set({ answeredAt: sql`now() + interval '1 hour'` })
      .where(and(eq(gameAnswers.sessionId, f.sessionId), eq(gameAnswers.questionId, f.questionId)));

    await submit(f, RIGHT);

    expect((await storedRow(f)).elapsedMs).toBe(0);
  });

  it("avg_answer_ms uses DB-computed elapsed_ms regardless of app clock skew", async () => {
    const first = await createFixture();
    skewAppClock(-HOUR_MS);
    await submit(first, WRONG);
    vi.useRealTimers();

    const firstElapsed = (await storedRow(first)).elapsedMs!;
    expect(firstElapsed).toBeGreaterThanOrEqual(0);
    expect(await avgAnswerMs(first.questionId)).toBe(firstElapsed);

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

  it("duplicate (losing) request does not overwrite elapsed_ms or answered_at", async () => {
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

describe("recordAnswer — avg_answer_ms is not lost under concurrency", () => {
  it("concurrent answers from two sessions average both samples", async () => {
    const first = await createFixture();
    const secondSessionId = await createSession(first.userId, [
      { questionId: first.questionId, letter: "z" },
    ]);
    const second: Fixture = { ...first, sessionId: secondSessionId };

    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '8 seconds'` })
      .where(eq(gameSessions.id, first.sessionId));
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '24 seconds'` })
      .where(eq(gameSessions.id, second.sessionId));

    await Promise.all([submit(first, WRONG), submit(second, WRONG)]);

    const firstElapsed = (await storedRow(first)).elapsedMs!;
    const secondElapsed = (await storedRow(second)).elapsedMs!;
    expect(await avgAnswerMs(first.questionId)).toBe(
      Math.round((firstElapsed + secondElapsed) / 2),
    );
  });
});

it("commits an answer and updates statistics when the weighted timing sum exceeds int32", async () => {
  const f = await createFixture();
  await db.insert(questionStats).values({
    questionId: f.questionId,
    shown: 8_600,
    correct: 4_000,
    wrong: 4_600,
    avgAnswerMs: 250_000,
  });

  expect(await submit(f, RIGHT)).toEqual({ status: "ok", outcome: "correct" });

  const row = await storedRow(f);
  expect(row.outcome).toBe("correct");
  expect(await counters(f.questionId)).toMatchObject({ shown: 8_601, correct: 4_001, wrong: 4_600 });
  expect(await avgAnswerMs(f.questionId)).toBe(
    Math.round((250_000 * 8_600 + row.elapsedMs!) / 8_601),
  );
});

describe("recordAnswer — finished and expired sessions", () => {
  it("once finished, neither answers nor passes are accepted; counters and row stay untouched", async () => {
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

  it("refuses answers when startedAt is older than GAME_DURATION_MS + SERVER_GAME_GRACE_MS", async () => {
    const f = await createFixture();
    const expiredMs = GAME_DURATION_MS + SERVER_GAME_GRACE_MS + 1_000;
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - (${expiredMs} * interval '1 millisecond')` })
      .where(eq(gameSessions.id, f.sessionId));

    expect(await submit(f, RIGHT)).toEqual({ status: "finished" });
    expect(await pass(f)).toEqual({ status: "finished" });

    expect(await statsFor(f.questionId)).toMatchObject({
      hasRow: false,
      shown: 0,
      correct: 0,
      wrong: 0,
      passed: 0,
      rejectedTotal: 0,
    });
    expect((await storedRow(f)).outcome).toBe("unanswered");
  });

  it("accepts answers within the grace period (e.g. 5s past 300s)", async () => {
    const f = await createFixture();
    const withinGraceMs = GAME_DURATION_MS + 5_000;
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - (${withinGraceMs} * interval '1 millisecond')` })
      .where(eq(gameSessions.id, f.sessionId));

    expect(await submit(f, RIGHT)).toEqual({ status: "ok", outcome: "correct" });
    expect(await counters(f.questionId)).toMatchObject({ shown: 1, correct: 1 });
    expect((await storedRow(f)).outcome).toBe("correct");
  });

  it("rejects an answer after waiting for a concurrent finish to commit", async () => {
    const f = await createFixture();

    let releaseFinish!: () => void;
    const finishLocked = new Promise<void>((resolve) => {
      releaseFinish = resolve;
    });
    let enterLock!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      enterLock = resolve;
    });

    // Hold an exclusive lock on game_sessions while setting ended_at (uncommitted).
    // recordAnswer's initial lookup can read the session, then its row lock
    // waits until this transaction commits.
    const finishingTx = db.transaction(async (tx) => {
      await tx
        .update(gameSessions)
        .set({ endedAt: sql`now()`, durationSeconds: 1 })
        .where(eq(gameSessions.id, f.sessionId));
      enterLock();
      await finishLocked;
    });

    await lockHeld;
    const answerPromise = submit(f, RIGHT);
    // Give recordAnswer time to pass its initial SELECT and wait for the lock.
    await sleep(50);
    releaseFinish();

    const [, answerResult] = await Promise.all([finishingTx, answerPromise]);

    expect(answerResult).toEqual({ status: "finished" });
    expect(await statsFor(f.questionId)).toMatchObject({
      hasRow: false,
      shown: 0,
      correct: 0,
    });
    expect((await storedRow(f)).outcome).toBe("unanswered");
  });
});

describe("recordAnswer — instant pass signal", () => {
  const instantPass = async (questionId: number) => {
    const [row] = await db
      .select({ instantPass: questionStats.instantPass })
      .from(questionStats)
      .where(eq(questionStats.questionId, questionId));
    return row?.instantPass ?? 0;
  };

  it("immediate pass increments instant_pass once; second pass does not recount", async () => {
    const f = await createFixture();

    await pass(f);
    await pass(f);

    expect(await instantPass(f.questionId)).toBe(1);
  });

  it("passing after reading the clue does not count as instant_pass", async () => {
    const f = await createFixture();
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '10 seconds'` })
      .where(eq(gameSessions.id, f.sessionId));

    await pass(f);

    expect(await instantPass(f.questionId)).toBe(0);
  });
});
