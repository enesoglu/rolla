// Imports the route handlers, which reach the database: the guard must come
// first (see tests/db-test-guard.test.ts).
import "../../../tests/support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth", () => ({ auth: vi.fn() }));

import { auth } from "../../../auth";
import {
  gameSessions,
  questionRevisions,
  questionReviews,
  questions,
  reviewVerdict,
  users,
} from "../../../db/schema";
import { db } from "../../../lib/db";
import { RATE_LIMITS_PER_MINUTE } from "../../../lib/rate-limit";
import { REVOKED_MEMBER_MESSAGE } from "../../../lib/submit-review";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  warmPool,
} from "../../../tests/support/db-fixtures";
import { GET, POST } from "./route";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

/**
 * Freeze the clock: the rate-limit window is 60 seconds and if a minute boundary
 * rolls over mid-test the bucket silently empties — breaking "both get 429 once
 * full" (a gate caught this once). Pick a mid-window instant; timers stay REAL,
 * only Date is faked (see tests/rate-limit-endpoints.test.ts for the same pattern).
 */
const FROZEN_NOW = new Date("2026-12-13T11:30:15.000Z");

beforeAll(warmPool);
beforeEach(() => {
  authMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FROZEN_NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  await cleanupFixtures();
});

async function activeQuestion(letter = "z") {
  return createQuestion(letter, { status: "active" });
}

/** Finished game: session with ended_at set. */
async function finishedSession(userId: string, questionId: number, letter = "z") {
  const sessionId = await createSession(userId, [{ questionId, letter }]);
  await db.update(gameSessions).set({ endedAt: new Date() }).where(eq(gameSessions.id, sessionId));
  return sessionId;
}

/** Moderator allowed through the gate (review is moderator-only) with a reviewable question in a finished game. */
async function memberWithQuestion(letter = "z") {
  const userId = await createUser();
  const questionId = await activeQuestion(letter);
  await finishedSession(userId, questionId, letter);
  authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
  return { userId, questionId };
}

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

async function reviewsFor(questionId: number) {
  return db.select().from(questionReviews).where(eq(questionReviews.questionId, questionId));
}

describe("GET /api/review — next question", () => {
  it("returns 401 for an unauthenticated client", async () => {
    authMock.mockResolvedValue(null);

    expect((await GET()).status).toBe(401);
  });

  it("returns question, letter, clue and canonical answer with today's count", async () => {
    const { questionId } = await memberWithQuestion("z");

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      question: { questionId, locale: "tr", letter: "z", clue: "test ipucu", answer: "zeytin" },
      judgedToday: 0,
    });
  });

  it("returns null when no questions remain; today's count is still populated", async () => {
    const { userId, questionId } = await memberWithQuestion("z");
    await db.insert(questionReviews).values({ questionId, userId, verdict: "sound" });

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ question: null, judgedToday: 1 });
  });

  it("returns 403 for a member whose contributions were revoked", async () => {
    const { userId } = await memberWithQuestion("z");
    await db.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));

    expect((await GET()).status).toBe(403);
  });

  it("shares the same rate-limit bucket across GET and POST: once full, both return 429", async () => {
    await memberWithQuestion("z");

    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.review; i++) {
      expect((await GET()).status, `request ${i}`).toBe(200);
    }

    expect((await GET()).status).toBe(429);
    expect((await post({ questionId: 1, verdict: "sound" })).status).toBe(429);
    await expect(reviewsFor(1)).resolves.toEqual([]);
  });
});

describe("POST /api/review — gates", () => {
  it("returns 401 for an unauthenticated client", async () => {
    authMock.mockResolvedValue(null);

    expect((await post({ questionId: 1, verdict: "sound" })).status).toBe(401);
  });

  it.each([null, 7, [], '"text"'])("returns 400 for non-object body (%j)", async (raw) => {
    await memberWithQuestion("z");

    const response = await POST(
      new Request("http://localhost/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(raw),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("returns 400 for missing or invalid fields: questionId and verdict required", async () => {
    const { questionId } = await memberWithQuestion("z");

    for (const body of [
      {},
      { questionId },
      { verdict: "sound" },
      { questionId: null, verdict: "sound" },
      { questionId: 1.5, verdict: "sound" },
      { questionId: "3", verdict: "sound" },
      { questionId, verdict: "nonsense" },
      { questionId, verdict: null },
    ]) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });

  it("refuses a revoked member with 403 and writes nothing", async () => {
    const { userId, questionId } = await memberWithQuestion("z");
    await db.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));

    const response = await post({ questionId, verdict: "sound" });

    expect(response.status).toBe(403);
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });

  it("refuses a question the member never played with 403 and writes nothing", async () => {
    await memberWithQuestion("z");
    const strangersQuestion = await activeQuestion("y"); // active, but member didn't play it

    const response = await post({ questionId: strangersQuestion, verdict: "broken" });

    expect(response.status).toBe(403);
    await expect(reviewsFor(strangersQuestion)).resolves.toEqual([]);
  });

  it("refuses a question from an unfinished game with 403", async () => {
    const userId = await createUser();
    const questionId = await activeQuestion("z");
    await createSession(userId, [{ questionId, letter: "z" }]); // no ended_at
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });

    const response = await post({ questionId, verdict: "broken" });

    expect(response.status).toBe(403);
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });

  it("refuses a question from someone else's finished game with 403", async () => {
    await memberWithQuestion("z");
    const stranger = await createUser();
    const questionId = await activeQuestion("y");
    await finishedSession(stranger, questionId, "y");

    const response = await post({ questionId, verdict: "broken" });

    expect(response.status).toBe(403);
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });

  it("refuses a pulled question even if played in a finished game", async () => {
    const userId = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(userId, questionId, "z");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });

    const response = await post({ questionId, verdict: "broken" });

    expect(response.status).toBe(403);
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });
});

describe("POST /api/review — waiting in the lock queue", () => {
  /** Transaction carrier for the gate: whileHeld mutates the world on the GATE'S connection. */
  type GateTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

  /**
   * Externally held question lock: POST passes the early checks and blocks on
   * recordReview's row lock (PROVEN by counting waiters), `whileHeld` mutates
   * the world WHILE waiting on the gate's own connection, then the gate
   * releases. This forces the "pre-read went stale" case: real wait, mutation
   * right in the middle of waiting. whileHeld runs inside the gate's
   * transaction so another connection writing the question would block on the
   * gate's own lock.
   */
  function holdQuestionRow(
    questionId: number,
    whileHeld: (tx: GateTx) => Promise<void>,
  ): { held: Promise<void>; release: Promise<void> } {
    let signalHeld!: () => void;
    const held = new Promise<void>((resolve) => {
      signalHeld = resolve;
    });

    const release = db
      .transaction(async (tx) => {
        await tx
          .select({ one: sql`1` })
          .from(questions)
          .where(eq(questions.id, questionId))
          .for("update");
        const pidResult = await tx.execute(sql`select pg_backend_pid() as pid`);
        const gatePid = (pidResult.rows[0] as { pid: number }).pid;
        signalHeld();

        // Two-hop count: a second waiter blocks on the first's tuple barrier;
        // the gate sees waiters directly or via the barrier.
        for (let attempt = 0; attempt < 400; attempt++) {
          const waiting = await db.execute(sql`
            select count(*)::int as waiting
            from pg_stat_activity a
            where exists (
              select 1
              from pg_stat_activity b
              where b.pid = any(pg_blocking_pids(a.pid))
                and (b.pid = ${gatePid} or ${gatePid} = any(pg_blocking_pids(b.pid)))
            )
          `);
          if (Number((waiting.rows[0] as { waiting: number }).waiting) >= 1) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        await whileHeld(tx);
      })
      .then(() => {});

    return { held, release };
  }

  it("if the question is pulled while waiting: returns 403 and writes nothing", async () => {
    const { questionId } = await memberWithQuestion("z");

    const gate = holdQuestionRow(questionId, async (tx) => {
      // A moderator pulls the question MID-WAIT — on the gate's own
      // connection while holding its own lock.
      await tx.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));
    });
    await gate.held; // lock is held; release POST into the queue

    const responsePromise = post({ questionId, verdict: "broken" });
    await gate.release; // POST entered queue, question was pulled, lock released

    const response = await responsePromise;
    expect(response.status).toBe(403);
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
    await expect(
      db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId)),
    ).resolves.toEqual([]);
  });

  it("if the member is revoked while waiting: returns 403, reason and writes nothing", async () => {
    const { userId, questionId } = await memberWithQuestion("z");

    const gate = holdQuestionRow(questionId, async (tx) => {
      // users row is not locked; commits immediately on the gate's connection.
      await tx.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));
    });
    await gate.held;

    const responsePromise = post({ questionId, verdict: "broken" });
    await gate.release;

    const response = await responsePromise;
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: REVOKED_MEMBER_MESSAGE });
    await expect(reviewsFor(questionId)).resolves.toEqual([]);
  });
});

describe("POST /api/review — verdicts", () => {
  it("writes a valid verdict and returns ok", async () => {
    const { userId, questionId } = await memberWithQuestion("z");

    const response = await post({ questionId, verdict: "sound" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    await expect(reviewsFor(questionId)).resolves.toMatchObject([
      { userId, verdict: "sound" },
    ]);
  });

  it("accepts all three verdicts", async () => {
    for (const verdict of ["sound", "broken", "unsure"] as const) {
      const { questionId } = await memberWithQuestion("z");

      const response = await post({ questionId, verdict });

      expect(response.status, verdict).toBe(200);
      await expect(reviewsFor(questionId)).resolves.toMatchObject([{ verdict }]);
    }
  });

  it("accepts every verdict in the schema and rejects any outside it (drift guard)", async () => {
    // If a value is added to the enum and VERDICTS is forgotten (or vice versa),
    // this test fails: endpoint and schema must agree on one list.
    const { questionId } = await memberWithQuestion("z");

    for (const verdict of reviewVerdict.enumValues) {
      const response = await post({ questionId, verdict });
      expect(response.status, verdict).toBe(200);
    }

    expect((await post({ questionId, verdict: "flagged" })).status).toBe(400);
  });

  it("submitting the same verdict a second time changes nothing", async () => {
    const { userId, questionId } = await memberWithQuestion("z");
    await post({ questionId, verdict: "sound" });

    await post({ questionId, verdict: "sound" });

    const rows = await reviewsFor(questionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId, verdict: "sound" });
  });

  it("changing verdict updates the row", async () => {
    const { questionId } = await memberWithQuestion("z");
    await post({ questionId, verdict: "broken" });

    await post({ questionId, verdict: "unsure" });

    await expect(reviewsFor(questionId)).resolves.toMatchObject([{ verdict: "unsure" }]);
  });

  it("runs consensus end-to-end: the third broken verdict quarantines the question", async () => {
    const questionId = await activeQuestion("z");
    const members = await Promise.all(
      Array.from({ length: 3 }, async () => {
        const userId = await createUser();
        await finishedSession(userId, questionId, "z");
        return userId;
      }),
    );

    for (const [index, userId] of members.entries()) {
      authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
      const response = await post({ questionId, verdict: "broken" });
      expect(response.status, `member ${index}`).toBe(200);
    }

    const [question] = await db.select().from(questions).where(eq(questions.id, questionId));
    expect(question.status).toBe("quarantined");

    const [revision] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, questionId));
    expect(revision).toMatchObject({
      type: "status_changed",
      appliedByUserId: null,
      reason: "Üye konsensüsü: 3 hatalı, 0 sağlam hüküm.",
    });
  });
});
