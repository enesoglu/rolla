// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  acceptedAnswers,
  questionReports,
  questionRevisions,
  questions,
  questionStats,
  users,
} from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  dbNow,
  HOUR_MS,
  setQuestionStats,
  skewAppClock,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import {
  claimReport,
  creditReporters,
  explainMissedClaim,
  rejectReport,
} from "./resolve-report";

beforeAll(warmPool);
afterEach(async () => {
  vi.useRealTimers();
  await cleanupFixtures();
});

/** Claims as a fresh moderator user unless one is given (resolved_by is a foreign key). */
async function claimInOwnTransaction(
  reportId: number,
  status: "applied" | "rejected" = "applied",
  resolverId?: string,
) {
  const moderator = resolverId ?? (await createUser());
  return db.transaction((tx) => claimReport(tx, reportId, status, moderator));
}

async function rowOf(reportId: number) {
  const [row] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
  return row;
}

const statusOf = async (reportId: number) => (await rowOf(reportId))?.status;

describe("claimReport", () => {
  it("claims a pending report: moves it to the outcome and returns it", async () => {
    const q = await createQuestion("z");
    const { reportId, userId } = await createReport({
      questionId: q,
      type: "alt_answer_valid",
      userTypedAnswer: "zeytinyağı",
    });

    const claimed = await claimInOwnTransaction(reportId, "applied");

    expect(claimed).toEqual({
      id: reportId,
      questionId: q,
      userId,
      type: "alt_answer_valid",
      userTypedAnswer: "zeytinyağı",
    });
    expect(await statusOf(reportId)).toBe("applied");
  });

  it("moves it to rejected when that is the outcome", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    await claimInOwnTransaction(reportId, "rejected");

    expect(await statusOf(reportId)).toBe("rejected");
  });

  it("does not claim a report twice: the second call gets nothing and changes nothing", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    const first = await claimInOwnTransaction(reportId, "applied");
    const second = await claimInOwnTransaction(reportId, "rejected");

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await statusOf(reportId)).toBe("applied");
  });

  it("does not claim a report that is not pending, whatever its status", async () => {
    const q = await createQuestion("z");
    for (const [type, status] of [
      ["bad_clue", "applied"],
      ["wrong_answer", "rejected"],
      ["alt_answer_valid", "reverted"],
    ] as const) {
      const { reportId } = await createReport({ questionId: q, type, status });

      expect(await claimInOwnTransaction(reportId, "applied"), status).toBeNull();
      expect(await statusOf(reportId), status).toBe(status);
    }
  });

  it("returns nothing for a report that does not exist", async () => {
    expect(await claimInOwnTransaction(2_000_000_000)).toBeNull();
  });

  it("lets exactly one of many simultaneous claims win", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    const results = await Promise.all(
      Array.from({ length: 12 }, () => claimInOwnTransaction(reportId, "applied")),
    );

    expect(results.filter((claimed) => claimed !== null)).toHaveLength(1);
    expect(await statusOf(reportId)).toBe("applied");
  });

  it("rolls the claim back with its transaction", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    const moderator = await createUser();

    await expect(
      db.transaction(async (tx) => {
        await claimReport(tx, reportId, "applied", moderator);
        throw new Error("something later in the transaction failed");
      }),
    ).rejects.toThrow("something later");

    expect(await statusOf(reportId)).toBe("pending");
    expect((await rowOf(reportId)).resolvedAt).toBeNull();
    expect((await rowOf(reportId)).resolvedByUserId).toBeNull();
  });
});

describe("claimReport — who and when", () => {
  it("leaves resolved_at and resolved_by empty until the report is claimed", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    const row = await rowOf(reportId);

    expect(row.resolvedAt).toBeNull();
    expect(row.resolvedByUserId).toBeNull();
  });

  it("records the resolving moderator and the time", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });
    const moderator = await createUser();
    const before = await dbNow();

    await claimInOwnTransaction(reportId, "applied", moderator);

    const row = await rowOf(reportId);
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).toBeInstanceOf(Date);
    expect(row.resolvedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(row.resolvedAt!.getTime()).toBeLessThanOrEqual((await dbNow()).getTime() + 1000);
  });

  it("stamps rejections too", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });
    const moderator = await createUser();

    await claimInOwnTransaction(reportId, "rejected", moderator);

    const row = await rowOf(reportId);
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
  });

  it("takes the time from the database clock, not the app server's", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });
    skewAppClock(HOUR_MS);

    await claimInOwnTransaction(reportId, "applied");

    // With the app clock an hour ahead, an app-side `new Date()` would land an hour in the future.
    const row = await rowOf(reportId);
    expect(Math.abs(row.resolvedAt!.getTime() - (await dbNow()).getTime())).toBeLessThan(60_000);
  });

  it("leaves the winner's stamp alone when a later claim loses", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });
    const winner = await createUser();
    const loser = await createUser();

    await claimInOwnTransaction(reportId, "applied", winner);
    const stamped = await rowOf(reportId);
    await claimInOwnTransaction(reportId, "rejected", loser);

    const row = await rowOf(reportId);
    expect(row.resolvedByUserId).toBe(winner);
    expect(row.resolvedAt).toEqual(stamped.resolvedAt);
    expect(row.status).toBe("applied");
  });
});

describe("explainMissedClaim", () => {
  it("says a report that exists but was not claimable is already resolved", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q, status: "applied" });

    expect(await explainMissedClaim(db, reportId)).toEqual({ status: "already_resolved" });
  });

  it("says a report that does not exist is not found", async () => {
    expect(await explainMissedClaim(db, 2_000_000_000)).toEqual({ status: "not_found" });
  });
});

describe("creditReporters", () => {
  async function countersOf(userId: string) {
    const [row] = await db
      .select({
        resolved: users.reportsResolved,
        accurate: users.reportsAccurate,
        trustScore: users.trustScore,
      })
      .from(users)
      .where(eq(users.id, userId));
    return row;
  }

  const credit = (ids: string[], accurate: boolean) =>
    db.transaction((tx) => creditReporters(tx, ids, accurate));

  it("counts an accurate report as resolved and accurate", async () => {
    const user = await createUser();

    await credit([user], true);

    expect(await countersOf(user)).toMatchObject({ resolved: 1, accurate: 1 });
  });

  it("counts an inaccurate report as resolved only", async () => {
    const user = await createUser();

    await credit([user], false);

    expect(await countersOf(user)).toMatchObject({ resolved: 1, accurate: 0 });
  });

  it("adds to what is already there instead of overwriting it", async () => {
    const user = await createUser();
    await db.update(users).set({ reportsResolved: 7, reportsAccurate: 3 }).where(eq(users.id, user));

    await credit([user], true);
    await credit([user], false);

    expect(await countersOf(user)).toMatchObject({ resolved: 9, accurate: 4 });
  });

  it("credits a reporter once per report when they appear more than once", async () => {
    const user = await createUser();

    await credit([user, user, user], true);

    expect(await countersOf(user)).toMatchObject({ resolved: 3, accurate: 3 });
  });

  it("credits every reporter in the list and nobody else", async () => {
    const [a, b, bystander] = [await createUser(), await createUser(), await createUser()];

    await credit([a, b, a], true);

    expect(await countersOf(a)).toMatchObject({ resolved: 2, accurate: 2 });
    expect(await countersOf(b)).toMatchObject({ resolved: 1, accurate: 1 });
    expect(await countersOf(bystander)).toMatchObject({ resolved: 0, accurate: 0 });
  });

  it("does nothing for an empty list", async () => {
    const user = await createUser();

    await credit([], true);

    expect(await countersOf(user)).toMatchObject({ resolved: 0, accurate: 0 });
  });

  it("does not touch the trust score: only the counters accumulate", async () => {
    const user = await createUser();

    await credit([user], true);

    expect((await countersOf(user)).trustScore).toBe(0.5);
  });

  it("loses no update when many resolutions credit the same reporter at once", async () => {
    const user = await createUser();

    await Promise.all(Array.from({ length: 10 }, () => credit([user], true)));

    expect(await countersOf(user)).toMatchObject({ resolved: 10, accurate: 10 });
  });

  it("is undone with its transaction", async () => {
    const user = await createUser();

    await expect(
      db.transaction(async (tx) => {
        await creditReporters(tx, [user], true);
        throw new Error("later failure");
      }),
    ).rejects.toThrow("later failure");

    expect(await countersOf(user)).toMatchObject({ resolved: 0, accurate: 0 });
  });
});

/** Everything about a question that a resolution could change, in one comparable value. */
async function snapshotQuestion(questionId: number) {
  const [question] = await db.select().from(questions).where(eq(questions.id, questionId));
  const answers = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId));
  const revisions = await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId));
  const stats = await db.select().from(questionStats).where(eq(questionStats.questionId, questionId));
  return { question, answers, revisionCount: revisions.length, stats };
}

async function reporterCounters(userId: string) {
  const [row] = await db
    .select({ resolved: users.reportsResolved, accurate: users.reportsAccurate })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

describe("rejectReport", () => {
  it("rejects the report, stamps it, and counts it as resolved but not accurate", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, type: "bad_clue" });

    const result = await rejectReport({ reportId, moderatorId: moderator });

    expect(result).toEqual({ status: "resolved" });
    const row = await rowOf(reportId);
    expect(row.status).toBe("rejected");
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("does not touch the question: no change, no new answer, no revision", async () => {
    const q = await createQuestion("z");
    await setQuestionStats(q, { shown: 5, correct: 2 });
    const moderator = await createUser();
    const { reportId } = await createReport({
      questionId: q,
      type: "alt_answer_valid",
      userTypedAnswer: "zeytinyağı",
    });
    const before = await snapshotQuestion(q);

    await rejectReport({ reportId, moderatorId: moderator });

    expect(await snapshotQuestion(q)).toEqual(before);
    expect(before.revisionCount).toBe(0);
  });

  it("leaves the question's other pending reports pending", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const target = await createReport({ questionId: q, type: "bad_clue" });
    const sibling = await createReport({ questionId: q, type: "wrong_answer" });

    await rejectReport({ reportId: target.reportId, moderatorId: moderator });

    expect(await statusOf(sibling.reportId)).toBe("pending");
    expect(await reporterCounters(sibling.userId)).toEqual({ resolved: 0, accurate: 0 });
  });

  it("counts a double submission once: the second gets already_resolved and changes nothing", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q });

    const first = await rejectReport({ reportId, moderatorId: moderator });
    const second = await rejectReport({ reportId, moderatorId: moderator });

    expect(first).toEqual({ status: "resolved" });
    expect(second).toEqual({ status: "already_resolved" });
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("counts simultaneous submissions once", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q });

    const results = await Promise.all(
      Array.from({ length: 10 }, () => rejectReport({ reportId, moderatorId: moderator })),
    );

    expect(results.filter((r) => r.status === "resolved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_resolved")).toHaveLength(9);
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("does not reject a report someone else already settled, and counts nothing for it", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, status: "applied" });

    const result = await rejectReport({ reportId, moderatorId: moderator });

    expect(result).toEqual({ status: "already_resolved" });
    expect(await statusOf(reportId)).toBe("applied");
    expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
  });

  it("answers not_found for a report that does not exist", async () => {
    const moderator = await createUser();

    expect(await rejectReport({ reportId: 2_000_000_000, moderatorId: moderator })).toEqual({
      status: "not_found",
    });
  });
});
