// Touches the database: refuses to run unless DATABASE_URL targets localhost.
// Must be imported before any DB-touching module (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Used only for the compile-time @ts-expect-error guard below.
import { db as sharedDb } from "../lib/db";
import type { DbExecutor } from "../lib/db-executor";
import {
  acceptedAnswers,
  accounts,
  gameAnswers,
  gameSessions,
  questionReports,
  questionRevisions,
  questionReviews,
  questionStats,
  questions,
  rejectedAnswers,
  sessions as authSessions,
  users,
} from "./schema";
import { normalizeAnswer } from "./normalize";
import { resetPilotState, type PilotResetTx } from "./reset-pilot-state";
import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";

let tw: ThrowawayDb;

beforeAll(async () => {
  tw = await createThrowawayDatabase("state");
});

afterAll(async () => {
  await tw.drop();
});

class AlwaysRollback extends Error {}

async function rolledBack<T>(work: (tx: PilotResetTx) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await tw.db.transaction(async (tx) => {
      value = await work(tx);
      throw new AlwaysRollback();
    });
  } catch (error) {
    if (!(error instanceof AlwaysRollback)) throw error;
  }
  return value as T;
}

type Scenario = {
  playerId: string;
  draftQ: number;
  quarantinedQ: number;
  retiredQ: number;
  modAnswerId: number;
  consensusAnswerId: number;
  reportId: number;
};

async function plantFullScenario(executor: DbExecutor): Promise<Scenario> {
  const [player] = await executor
    .insert(users)
    .values({
      id: `pilot-reset-${Math.random().toString(36).slice(2)}`,
      email: `pilot-reset-${Math.random().toString(36).slice(2)}@localhost`,
      role: "moderator",
      trustScore: 0.9,
      reportsResolved: 3,
      reportsAccurate: 2,
      goldSeen: 5,
      goldCorrect: 4,
      contributionsRevokedAt: new Date("2030-06-01T12:00:00Z"),
    })
    .returning({ id: users.id });
  const playerId = player.id;

  await executor.insert(accounts).values({
    userId: playerId,
    type: "oauth",
    provider: "google",
    providerAccountId: playerId,
  });
  await executor.insert(authSessions).values({
    sessionToken: `pilot-reset-${playerId}`,
    userId: playerId,
    expires: new Date("2031-01-01T00:00:00Z"),
  });

  const [draftQ] = await executor
    .insert(questions)
    .values({ letter: "z", clue: "test clue", status: "draft" })
    .returning({ id: questions.id });
  const [quarantinedQ] = await executor
    .insert(questions)
    .values({ letter: "y", clue: "test clue", status: "quarantined" })
    .returning({ id: questions.id });
  const [retiredQ] = await executor
    .insert(questions)
    .values({ letter: "v", clue: "test clue", status: "retired" })
    .returning({ id: questions.id });

  await executor.insert(acceptedAnswers).values({
    questionId: draftQ.id,
    answerText: "zeytin",
    normalizedAnswer: normalizeAnswer("zeytin"),
    isCanonical: true,
  });
  const [modAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: draftQ.id,
      answerText: "mod answer",
      normalizedAnswer: normalizeAnswer("mod answer"),
      origin: "moderator",
    })
    .returning({ id: acceptedAnswers.id });
  const [consensusAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: draftQ.id,
      answerText: "consensus answer",
      normalizedAnswer: normalizeAnswer("consensus answer"),
      origin: "consensus",
    })
    .returning({ id: acceptedAnswers.id });

  const [playSession] = await executor
    .insert(gameSessions)
    .values({ userId: playerId })
    .returning({ id: gameSessions.id });
  await executor.insert(gameAnswers).values({
    sessionId: playSession.id,
    questionId: draftQ.id,
    letter: "z",
    outcome: "wrong",
    submittedAnswer: "isyan",
  });

  const [reportSession] = await executor
    .insert(gameSessions)
    .values({ userId: playerId })
    .returning({ id: gameSessions.id });
  const [report] = await executor
    .insert(questionReports)
    .values({
      questionId: draftQ.id,
      userId: playerId,
      sessionId: reportSession.id,
      type: "alt_answer_valid",
      status: "pending",
    })
    .returning({ id: questionReports.id });

  await executor.insert(questionReviews).values({
    questionId: draftQ.id,
    userId: playerId,
    verdict: "sound",
  });
  await executor.insert(questionStats).values({ questionId: draftQ.id, shown: 10, correct: 1, wrong: 2 });
  await executor.insert(rejectedAnswers).values({
    questionId: draftQ.id,
    normalizedAnswer: normalizeAnswer("isyan"),
    count: 5,
  });

  await executor.insert(questionRevisions).values([
    {
      questionId: draftQ.id,
      type: "clue_edited",
      before: { clue: "old clue" },
      after: { clue: "test clue" },
      appliedByUserId: playerId,
    },
    {
      questionId: draftQ.id,
      type: "difficulty_changed",
      before: { difficulty: 2 },
      after: { difficulty: 3 },
      appliedByUserId: playerId,
    },
    {
      questionId: retiredQ.id,
      type: "clue_edited",
      before: { clue: "old" },
      after: { clue: "new" },
      revertedAt: new Date("2030-06-02T00:00:00Z"),
      revertedByUserId: playerId,
    },
    {
      questionId: quarantinedQ.id,
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      appliedByUserId: playerId,
    },
  ]);

  return {
    playerId,
    draftQ: draftQ.id,
    quarantinedQ: quarantinedQ.id,
    retiredQ: retiredQ.id,
    modAnswerId: modAnswer.id,
    consensusAnswerId: consensusAnswer.id,
    reportId: report.id,
  };
}

function executorThatFailsOnDeleteOf(table: object, tx: PilotResetTx): PilotResetTx {
  return new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop !== "delete") {
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      }
      return (...args: Parameters<typeof target.delete>) => {
        if (args[0] === table) throw new Error("test error: intentional delete failure");
        return target.delete(...args);
      };
    },
  });
}

describe("db/reset-pilot-state — resetPilotState", () => {
  it("clears all telemetry in one transaction, preserves accounts and seed answers, and returns counts", async () => {
    await rolledBack(async (tx) => {
      const f = await plantFullScenario(tx);
      const summary = await resetPilotState(tx);

      expect(summary.database).toBe(tw.name);
      expect(summary.deletes).toEqual({
        questionReviews: 1,
        questionReports: 1,
        questionRevisions: 4,
        gameAnswers: 1,
        gameSessions: 2,
        rejectedAnswers: 1,
        questionStats: 1,
        acceptedAnswers: 2,
      });
      expect(summary.usersReset).toBe(1);
      expect(summary.questionsActivated).toBe(1);

      expect(summary.manual.retired).toEqual([{ id: f.retiredQ, letter: "v", clue: "test clue" }]);
      expect(summary.manual.draft).toEqual([{ id: f.draftQ, letter: "z", clue: "test clue" }]);
      expect(summary.manual.liveEdited).toEqual([
        {
          id: f.draftQ,
          letter: "z",
          clue: "test clue",
          edits: [
            { type: "clue_edited", before: { clue: "old clue" }, after: { clue: "test clue" } },
            { type: "difficulty_changed", before: { difficulty: 2 }, after: { difficulty: 3 } },
          ],
        },
      ]);

      expect(
        await tx.select({ id: questionReviews.id }).from(questionReviews).where(eq(questionReviews.questionId, f.draftQ)),
      ).toEqual([]);
      expect(
        await tx.select({ id: questionReports.id }).from(questionReports).where(eq(questionReports.id, f.reportId)),
      ).toEqual([]);
      expect(
        await tx.select({ id: questionRevisions.id }).from(questionRevisions).where(eq(questionRevisions.questionId, f.draftQ)),
      ).toEqual([]);
      expect(
        await tx.select({ id: gameAnswers.id }).from(gameAnswers).where(eq(gameAnswers.questionId, f.draftQ)),
      ).toEqual([]);
      expect(
        await tx.select({ id: gameSessions.id }).from(gameSessions).where(inArray(gameSessions.userId, [f.playerId])),
      ).toEqual([]);
      expect(
        await tx.select().from(rejectedAnswers).where(eq(rejectedAnswers.questionId, f.draftQ)),
      ).toEqual([]);
      expect(
        await tx.select().from(questionStats).where(eq(questionStats.questionId, f.draftQ)),
      ).toEqual([]);

      const answers = await tx
        .select({ id: acceptedAnswers.id, origin: acceptedAnswers.origin })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.draftQ));
      expect(answers).toHaveLength(1);
      expect(answers[0].origin).toBe("seed");

      const [player] = await tx.select().from(users).where(eq(users.id, f.playerId));
      expect(player).toMatchObject({
        role: "moderator",
        trustScore: 0.5,
        reportsResolved: 0,
        reportsAccurate: 0,
        goldSeen: 0,
        goldCorrect: 0,
        contributionsRevokedAt: null,
      });
      expect(
        await tx.select({ userId: accounts.userId }).from(accounts).where(eq(accounts.userId, f.playerId)),
      ).toHaveLength(1);
      expect(
        await tx.select({ userId: authSessions.userId }).from(authSessions).where(eq(authSessions.userId, f.playerId)),
      ).toHaveLength(1);

      expect((await tx.select({ status: questions.status }).from(questions).where(eq(questions.id, f.quarantinedQ)))[0].status).toBe("active");
      expect((await tx.select({ status: questions.status }).from(questions).where(eq(questions.id, f.retiredQ)))[0].status).toBe("retired");
      expect((await tx.select({ status: questions.status }).from(questions).where(eq(questions.id, f.draftQ)))[0].status).toBe("draft");
    });

    expect(await tw.db.select({ id: users.id }).from(users)).toEqual([]);
    expect(await tw.db.select({ id: questions.id }).from(questions)).toEqual([]);
  });

  it("reports zero changes on the second run", async () => {
    await rolledBack(async (tx) => {
      const f = await plantFullScenario(tx);

      const first = await resetPilotState(tx);
      expect(first.deletes.questionReports).toBe(1);
      expect(first.usersReset).toBe(1);
      expect(first.questionsActivated).toBe(1);

      const second = await resetPilotState(tx);
      expect(second.deletes).toEqual({
        questionReviews: 0,
        questionReports: 0,
        questionRevisions: 0,
        gameAnswers: 0,
        gameSessions: 0,
        rejectedAnswers: 0,
        questionStats: 0,
        acceptedAnswers: 0,
      });
      expect(second.usersReset).toBe(0);
      expect(second.questionsActivated).toBe(0);

      expect(second.manual.liveEdited).toEqual([]);
      expect(second.manual.retired).toEqual([{ id: f.retiredQ, letter: "v", clue: "test clue" }]);
      expect(second.manual.draft).toEqual([{ id: f.draftQ, letter: "z", clue: "test clue" }]);
    });
  });

  it("rolls back the entire transaction on mid-flight error", async () => {
    const f = await plantFullScenario(tw.db);

    let caught: unknown;
    try {
      await tw.db.transaction(async (tx) => {
        await resetPilotState(executorThatFailsOnDeleteOf(questionStats, tx));
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain("intentional");

    expect(
      await tw.db.select({ id: questionReviews.id }).from(questionReviews).where(eq(questionReviews.questionId, f.draftQ)),
    ).toHaveLength(1);
    expect(
      await tw.db.select({ id: questionReports.id }).from(questionReports).where(eq(questionReports.id, f.reportId)),
    ).toHaveLength(1);
    expect(
      await tw.db.select({ id: questionRevisions.id }).from(questionRevisions).where(eq(questionRevisions.questionId, f.draftQ)),
    ).toHaveLength(2);
    expect(
      await tw.db.select({ id: gameSessions.id }).from(gameSessions).where(inArray(gameSessions.userId, [f.playerId])),
    ).toHaveLength(2);
    expect(
      await tw.db.select({ id: gameAnswers.id }).from(gameAnswers).where(eq(gameAnswers.questionId, f.draftQ)),
    ).toHaveLength(1);
    expect(await tw.db.select().from(questionStats).where(eq(questionStats.questionId, f.draftQ))).toHaveLength(1);
    expect(
      await tw.db.select({ id: acceptedAnswers.id }).from(acceptedAnswers).where(eq(acceptedAnswers.questionId, f.draftQ)),
    ).toHaveLength(3);
    const [player] = await tw.db.select().from(users).where(eq(users.id, f.playerId));
    expect(player).toMatchObject({ role: "moderator", trustScore: 0.9, reportsResolved: 3 });
    expect(player.contributionsRevokedAt).not.toBeNull();
    expect(
      (await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.quarantinedQ)))[0].status,
    ).toBe("quarantined");
  });

  it.skip("rejects the shared pool — compile-time check only", () => {
    // @ts-expect-error sharedDb is a pool, not a transaction handle
    resetPilotState(sharedDb);
  });
});
