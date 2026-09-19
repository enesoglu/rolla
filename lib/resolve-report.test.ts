// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  questionReports,
  questionRevisions,
  questions,
  questionStats,
  users,
} from "../db/schema";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  createWrongAnswer,
  dbNow,
  HOUR_MS,
  RIGHT,
  setQuestionStats,
  skewAppClock,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { PULL_VINDICATES } from "./report-credit";
import {
  addAnswerFromReport,
  claimReport,
  creditReporters,
  explainMissedClaim,
  pullQuestion,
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

  /** One credit per id, all with the same outcome. */
  const credit = (ids: string[], accurate: boolean) =>
    db.transaction((tx) => creditReporters(tx, ids.map((userId) => ({ userId, accurate }))));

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

  it("credits each report by its own outcome, in one call: one accurate and one not for the same reporter", async () => {
    const user = await createUser();
    const other = await createUser();

    await db.transaction((tx) =>
      creditReporters(tx, [
        { userId: user, accurate: true },
        { userId: user, accurate: false },
        { userId: other, accurate: false },
      ]),
    );

    expect(await countersOf(user)).toMatchObject({ resolved: 2, accurate: 1 });
    expect(await countersOf(other)).toMatchObject({ resolved: 1, accurate: 0 });
  });

  it("does not deadlock when transactions credit the same reporters with different outcomes in different orders", async () => {
    const [a, b, c] = [await createUser(), await createUser(), await createUser()];

    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        db.transaction((tx) =>
          creditReporters(
            tx,
            i % 2
              ? [
                  { userId: c, accurate: true },
                  { userId: a, accurate: false },
                  { userId: b, accurate: true },
                ]
              : [
                  { userId: a, accurate: true },
                  { userId: b, accurate: false },
                  { userId: c, accurate: false },
                ],
          ),
        ),
      ),
    );

    expect(await countersOf(a)).toMatchObject({ resolved: 12, accurate: 6 });
    expect(await countersOf(b)).toMatchObject({ resolved: 12, accurate: 6 });
    expect(await countersOf(c)).toMatchObject({ resolved: 12, accurate: 6 });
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
        await creditReporters(tx, [{ userId: user, accurate: true }]);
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

async function revisionsOf(questionId: number) {
  return db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId));
}

const questionStatusOf = async (questionId: number) =>
  (await snapshotQuestion(questionId)).question.status;

describe("pullQuestion", () => {
  it("moves the question to the requested status and records one status_changed revision", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId } = await createReport({ questionId: q, type: "bad_clue" });

    const result = await pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" });

    expect(result).toMatchObject({ status: "resolved", closedReportIds: [reportId] });
    expect(await questionStatusOf(q)).toBe("quarantined");
    const revisions = await revisionsOf(q);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({
      type: "status_changed",
      before: { status: "draft" },
      after: { status: "quarantined" },
      sourceReportIds: [reportId],
      appliedByUserId: moderator,
      revertedAt: null,
    });
    expect(result.status === "resolved" && result.revisionId).toBe(revisions[0].id);
  });

  it("can retire the question too", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });

    await pullQuestion({ reportId, moderatorId: await createUser(), target: "retired" });

    expect(await questionStatusOf(q)).toBe("retired");
    expect((await revisionsOf(q))[0]).toMatchObject({
      before: { status: "draft" },
      after: { status: "retired" },
    });
  });

  it("closes every pending report of the question with one revision that lists them all", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const first = await createReport({ questionId: q, type: "bad_clue" });
    const second = await createReport({ questionId: q, type: "wrong_answer" });
    const third = await createReport({ questionId: q, type: "alt_answer_valid" });

    const result = await pullQuestion({
      reportId: second.reportId,
      moderatorId: moderator,
      target: "quarantined",
    });

    const all = [first.reportId, second.reportId, third.reportId].sort((a, b) => a - b);
    expect(result).toMatchObject({ status: "resolved", closedReportIds: all });
    for (const { reportId } of [first, second, third]) {
      const row = await rowOf(reportId);
      expect(row.status).toBe("applied");
      expect(row.resolvedByUserId).toBe(moderator);
      expect(row.resolvedAt).not.toBeNull();
    }
    const revisions = await revisionsOf(q);
    expect(revisions).toHaveLength(1);
    expect(revisions[0].sourceReportIds).toEqual(all);
  });

  it("credits every report a pull closes by its own type", async () => {
    const q = await createQuestion("z");
    const a = await createReport({ questionId: q, type: "bad_clue" });
    const b = await createReport({ questionId: q, type: "wrong_answer" });

    await pullQuestion({ reportId: a.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect(await reporterCounters(a.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await reporterCounters(b.userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("credits a reporter once per report when they filed two on the question", async () => {
    const q = await createQuestion("z");
    const first = await createReport({ questionId: q, type: "bad_clue" });
    await createReport({ questionId: q, userId: first.userId, type: "wrong_answer" });

    await pullQuestion({ reportId: first.reportId, moderatorId: await createUser(), target: "retired" });

    // Both reports resolved, and both are borne out by their types.
    expect(await reporterCounters(first.userId)).toEqual({ resolved: 2, accurate: 2 });
  });

  it("leaves reports that were already settled, and other questions' reports, alone", async () => {
    const q = await createQuestion("z");
    const otherQuestion = await createQuestion("y");
    const target = await createReport({ questionId: q, type: "bad_clue" });
    const settled = await createReport({ questionId: q, type: "wrong_answer", status: "rejected" });
    const elsewhere = await createReport({ questionId: otherQuestion });

    await pullQuestion({ reportId: target.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect(await statusOf(settled.reportId)).toBe("rejected");
    expect(await reporterCounters(settled.userId)).toEqual({ resolved: 0, accurate: 0 });
    expect((await revisionsOf(q))[0].sourceReportIds).toEqual([target.reportId]);
    expect(await statusOf(elsewhere.reportId)).toBe("pending");
    expect(await questionStatusOf(otherQuestion)).toBe("draft");
    expect(await revisionsOf(otherQuestion)).toEqual([]);
  });

  it("resolves nothing when the question is already in the requested status", async () => {
    const q = await createQuestion("z");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, q));
    const first = await createReport({ questionId: q, type: "bad_clue" });
    const second = await createReport({ questionId: q, type: "wrong_answer" });
    const before = await snapshotQuestion(q);

    const result = await pullQuestion({
      reportId: first.reportId,
      moderatorId: await createUser(),
      target: "quarantined",
    });

    expect(result).toEqual({ status: "already_in_status", currentStatus: "quarantined" });
    for (const { reportId } of [first, second]) {
      const row = await rowOf(reportId);
      expect(row.status).toBe("pending");
      expect(row.resolvedAt).toBeNull();
      expect(row.resolvedByUserId).toBeNull();
    }
    expect(await reporterCounters(first.userId)).toEqual({ resolved: 0, accurate: 0 });
    expect(await reporterCounters(second.userId)).toEqual({ resolved: 0, accurate: 0 });
    expect(await revisionsOf(q)).toEqual([]);
    expect(await snapshotQuestion(q)).toEqual(before);
  });

  it("does allow a change between the two pulled statuses, and records where it came from", async () => {
    const q = await createQuestion("z");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, q));
    const { reportId } = await createReport({ questionId: q });

    const result = await pullQuestion({ reportId, moderatorId: await createUser(), target: "retired" });

    expect(result.status).toBe("resolved");
    expect((await revisionsOf(q))[0]).toMatchObject({
      before: { status: "quarantined" },
      after: { status: "retired" },
    });
  });

  it("counts a double submission once: one revision, counters raised once", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, type: "bad_clue" });

    const first = await pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" });
    const second = await pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" });

    expect(first.status).toBe("resolved");
    expect(second).toEqual({ status: "already_resolved" });
    expect(await revisionsOf(q)).toHaveLength(1);
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("counts simultaneous submissions from the same report once", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, type: "bad_clue" });

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" }),
      ),
    );

    expect(results.filter((r) => r.status === "resolved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_resolved")).toHaveLength(7);
    expect(await revisionsOf(q)).toHaveLength(1);
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("lets moderators pull the same question from different reports at once: one revision, every reporter credited once", async () => {
    const q = await createQuestion("z");
    const reports = [
      await createReport({ questionId: q, type: "bad_clue" }),
      await createReport({ questionId: q, type: "wrong_answer" }),
      await createReport({ questionId: q, type: "alt_answer_valid" }),
    ];
    const moderators = await Promise.all(Array.from({ length: 9 }, () => createUser()));

    const results = await Promise.all(
      moderators.map((moderatorId, i) =>
        pullQuestion({ reportId: reports[i % 3].reportId, moderatorId, target: "quarantined" }),
      ),
    );

    expect(results.filter((r) => r.status === "resolved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_resolved")).toHaveLength(8);
    expect(await revisionsOf(q)).toHaveLength(1);
    // Every reporter is resolved exactly once, and accurate exactly when their own report's type is
    // borne out by a pull — whichever report the winning pull happened to start from.
    const types = ["bad_clue", "wrong_answer", "alt_answer_valid"] as const;
    for (const [index, report] of reports.entries()) {
      expect(await reporterCounters(report.userId), types[index]).toEqual({
        resolved: 1,
        accurate: PULL_VINDICATES[types[index]] ? 1 : 0,
      });
    }
  });

  it("stays consistent when a sibling report is rejected while the question is pulled", async () => {
    for (let round = 0; round < 5; round++) {
      const q = await createQuestion("z");
      const pulled = await createReport({ questionId: q, type: "bad_clue" });
      const sibling = await createReport({ questionId: q, type: "wrong_answer" });
      const moderators = [await createUser(), await createUser()];

      const [pull, reject] = await Promise.all([
        pullQuestion({ reportId: pulled.reportId, moderatorId: moderators[0], target: "quarantined" }),
        rejectReport({ reportId: sibling.reportId, moderatorId: moderators[1] }),
      ]);

      // Whichever got there first, the books balance: the sibling was settled exactly once, and
      // the revision lists exactly the reports that ended up applied.
      expect(pull.status).toBe("resolved");
      const siblingRow = await rowOf(sibling.reportId);
      expect(["applied", "rejected"]).toContain(siblingRow.status);
      // Resolved once either way. Closed by the pull, it is borne out (a wrong_answer report);
      // rejected, it is not.
      expect(await reporterCounters(sibling.userId)).toEqual({
        resolved: 1,
        accurate: siblingRow.status === "applied" ? 1 : 0,
      });
      expect(reject.status).toBe(siblingRow.status === "rejected" ? "resolved" : "already_resolved");
      const applied = [pulled.reportId, ...(siblingRow.status === "applied" ? [sibling.reportId] : [])];
      expect((await revisionsOf(q))[0].sourceReportIds).toEqual(applied.sort((a, b) => a - b));
    }
  });

  it("does not pull the question for a report someone else already settled", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q, status: "rejected" });

    const result = await pullQuestion({ reportId, moderatorId: await createUser(), target: "quarantined" });

    expect(result).toEqual({ status: "already_resolved" });
    expect(await questionStatusOf(q)).toBe("draft");
    expect(await revisionsOf(q)).toEqual([]);
  });

  it("answers not_found for a report that does not exist", async () => {
    expect(
      await pullQuestion({ reportId: 2_000_000_000, moderatorId: await createUser(), target: "retired" }),
    ).toEqual({ status: "not_found" });
  });
});

async function answersOf(questionId: number) {
  return db
    .select()
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, questionId))
    .orderBy(acceptedAnswers.id);
}

describe("addAnswerFromReport — typed answer", () => {
  it("adds the answer players typed as a moderator answer, linked to its revision", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId } = await createReport({
      questionId: q,
      type: "alt_answer_valid",
      userTypedAnswer: "  Zeytinyağı ",
    });

    const result = await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });

    expect(result).toMatchObject({ status: "resolved", answerText: "Zeytinyağı" });
    const [seed, added] = await answersOf(q);
    expect(seed).toMatchObject({ answerText: RIGHT, origin: "seed", isCanonical: true, revisionId: null });
    expect(added).toMatchObject({
      answerText: "Zeytinyağı",
      normalizedAnswer: normalizeAnswer("Zeytinyağı"),
      origin: "moderator",
      isCanonical: false,
    });
    const [revision] = await revisionsOf(q);
    expect(added.revisionId).toBe(revision.id);
    expect(result.status === "resolved" && [result.answerId, result.revisionId]).toEqual([added.id, revision.id]);
  });

  it("records an answer_added revision that names the report and the moderator", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId } = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });

    await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });

    const revisions = await revisionsOf(q);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({
      type: "answer_added",
      before: null,
      after: {
        answerText: "zeytinyağı",
        normalizedAnswer: "zeytinyagi",
        origin: "moderator",
        source: "user_typed_answer",
      },
      sourceReportIds: [reportId],
      appliedByUserId: moderator,
      revertedAt: null,
    });
    expect((revisions[0].after as { answerId: number }).answerId).toBe((await answersOf(q))[1].id);
  });

  it("resolves the report as applied, stamped, and credits its reporter as accurate", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });

    await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });

    const row = await rowOf(reportId);
    expect(row.status).toBe("applied");
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("leaves the question row and its other reports alone", async () => {
    const q = await createQuestion("z");
    const target = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });
    const sibling = await createReport({ questionId: q, type: "bad_clue" });
    const before = (await snapshotQuestion(q)).question;

    await addAnswerFromReport({ reportId: target.reportId, moderatorId: await createUser(), source: { kind: "typed" } });

    expect((await snapshotQuestion(q)).question).toEqual(before);
    expect(await statusOf(sibling.reportId)).toBe("pending");
  });

  it("makes the game accept every spelling of the new answer", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q, userTypedAnswer: "Zeytinyağı" });

    await addAnswerFromReport({ reportId, moderatorId: await createUser(), source: { kind: "typed" } });

    const accepted = new Set((await answersOf(q)).map((a) => a.normalizedAnswer));
    for (const spelling of ["zeytinyagi", "ZEYTİNYAĞI", "zeytin yağı"]) {
      expect(accepted.has(normalizeAnswer(spelling)), spelling).toBe(true);
    }
  });

  it("resolves nothing when the report has no typed answer, or only one that normalizes to nothing", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const before = await snapshotQuestion(q);

    for (const typed of [null, "", "   ", "???"]) {
      const { reportId, userId } = await createReport({
        questionId: q,
        type: typed === null ? "bad_clue" : typed === "" ? "wrong_answer" : typed === "   " ? "inappropriate" : "alt_answer_valid",
        userTypedAnswer: typed,
      });

      const result = await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });

      expect(result, JSON.stringify(typed)).toEqual({ status: "no_typed_answer" });
      const row = await rowOf(reportId);
      expect(row.status).toBe("pending");
      expect(row.resolvedAt).toBeNull();
      expect(row.resolvedByUserId).toBeNull();
      expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
    }
    expect(await snapshotQuestion(q)).toEqual(before);
  });
});

describe("addAnswerFromReport — rejected answer", () => {
  it("adds the spelling players typed most often, not the normalized form", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "Çekiç", 8);
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "cekic");
    const { reportId } = await createReport({ questionId: q });

    const result = await addAnswerFromReport({
      reportId,
      moderatorId: await createUser(),
      source: { kind: "rejected", normalizedAnswer: "cekic" },
    });

    expect(result).toMatchObject({ status: "resolved", answerText: "Çekiç" });
    const added = (await answersOf(q))[1];
    expect(added).toMatchObject({ answerText: "Çekiç", normalizedAnswer: "cekic", origin: "moderator" });
    expect((await revisionsOf(q))[0].after).toMatchObject({ answerText: "Çekiç", source: "rejected_answers" });
  });

  it("falls back to the normalized text when no raw spelling is left", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "kurek", 6);
    const { reportId } = await createReport({ questionId: q });

    const result = await addAnswerFromReport({
      reportId,
      moderatorId: await createUser(),
      source: { kind: "rejected", normalizedAnswer: "kurek" },
    });

    expect(result).toMatchObject({ status: "resolved", answerText: "kurek" });
    expect((await answersOf(q))[1]).toMatchObject({ answerText: "kurek", normalizedAnswer: "kurek" });
  });

  it("resolves the report and credits its reporter, whatever the report said", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "kurek", 6);
    const { reportId, userId } = await createReport({ questionId: q, type: "wrong_answer", userTypedAnswer: null });

    await addAnswerFromReport({
      reportId,
      moderatorId: await createUser(),
      source: { kind: "rejected", normalizedAnswer: "kurek" },
    });

    expect((await rowOf(reportId)).status).toBe("applied");
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("resolves nothing for an answer the question's rejected list does not have, including another question's", async () => {
    const q = await createQuestion("z");
    const other = await createQuestion("y");
    await addRejectedAnswer(other, "sonbahar", 9);
    const { reportId, userId } = await createReport({ questionId: q });
    const before = await snapshotQuestion(q);

    for (const normalizedAnswer of ["nonsense", "sonbahar", ""]) {
      const result = await addAnswerFromReport({
        reportId,
        moderatorId: await createUser(),
        source: { kind: "rejected", normalizedAnswer },
      });

      expect(result, normalizedAnswer).toEqual({ status: "unknown_rejected_answer" });
    }
    const row = await rowOf(reportId);
    expect(row.status).toBe("pending");
    expect(row.resolvedAt).toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
    expect(await snapshotQuestion(q)).toEqual(before);
  });
});

describe("addAnswerFromReport — an answer that is already accepted", () => {
  it("gives no error, resolves nothing and writes no revision", async () => {
    const q = await createQuestion("z");
    // "Zeytin" normalizes to the fixture's seed answer.
    const { reportId, userId } = await createReport({ questionId: q, userTypedAnswer: "Zeytin" });
    const before = await snapshotQuestion(q);

    const result = await addAnswerFromReport({
      reportId,
      moderatorId: await createUser(),
      source: { kind: "typed" },
    });

    expect(result).toEqual({ status: "already_accepted" });
    const row = await rowOf(reportId);
    expect(row.status).toBe("pending");
    expect(row.resolvedAt).toBeNull();
    expect(row.resolvedByUserId).toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
    expect(await revisionsOf(q)).toEqual([]);
    expect(await snapshotQuestion(q)).toEqual(before);
  });

  it("swallows the unique-index conflict for a rejected answer that became accepted meanwhile", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "zeytin", 5);
    const { reportId } = await createReport({ questionId: q });

    const result = await addAnswerFromReport({
      reportId,
      moderatorId: await createUser(),
      source: { kind: "rejected", normalizedAnswer: "zeytin" },
    });

    expect(result).toEqual({ status: "already_accepted" });
    expect(await statusOf(reportId)).toBe("pending");
    expect(await answersOf(q)).toHaveLength(1);
    expect(await revisionsOf(q)).toEqual([]);
  });

  it("adds an answer once when two reports ask for it: the second gets already_accepted and stays pending", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const first = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });
    const second = await createReport({ questionId: q, type: "wrong_answer", userTypedAnswer: "Zeytinyağı" });

    const one = await addAnswerFromReport({ reportId: first.reportId, moderatorId: moderator, source: { kind: "typed" } });
    const two = await addAnswerFromReport({ reportId: second.reportId, moderatorId: moderator, source: { kind: "typed" } });

    expect(one.status).toBe("resolved");
    expect(two).toEqual({ status: "already_accepted" });
    expect(await statusOf(second.reportId)).toBe("pending");
    expect(await answersOf(q)).toHaveLength(2);
    expect(await revisionsOf(q)).toHaveLength(1);
    expect(await reporterCounters(first.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await reporterCounters(second.userId)).toEqual({ resolved: 0, accurate: 0 });
  });
});

describe("addAnswerFromReport — double submission and races", () => {
  it("counts a double submission once: one answer, one revision, counters raised once", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });

    const first = await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });
    const second = await addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } });

    expect(first.status).toBe("resolved");
    expect(second).toEqual({ status: "already_resolved" });
    expect(await answersOf(q)).toHaveLength(2);
    expect(await revisionsOf(q)).toHaveLength(1);
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("counts simultaneous submissions once", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, userTypedAnswer: "zeytinyağı" });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        addAnswerFromReport({ reportId, moderatorId: moderator, source: { kind: "typed" } }),
      ),
    );

    expect(results.filter((r) => r.status === "resolved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_resolved")).toHaveLength(9);
    expect(await answersOf(q)).toHaveLength(2);
    expect(await revisionsOf(q)).toHaveLength(1);
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("adds the same answer once when several reports ask for it at the same moment, crediting only the winner", async () => {
    const q = await createQuestion("z");
    const reports = [
      await createReport({ questionId: q, type: "alt_answer_valid", userTypedAnswer: "bahar" }),
      await createReport({ questionId: q, type: "wrong_answer", userTypedAnswer: "Bahar" }),
      await createReport({ questionId: q, type: "bad_clue", userTypedAnswer: "BAHAR" }),
    ];
    const moderators = await Promise.all(Array.from({ length: 3 }, () => createUser()));

    const results = await Promise.all(
      reports.map((r, i) =>
        addAnswerFromReport({ reportId: r.reportId, moderatorId: moderators[i], source: { kind: "typed" } }),
      ),
    );

    expect(results.filter((r) => r.status === "resolved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_accepted")).toHaveLength(2);
    expect(await answersOf(q)).toHaveLength(2);
    expect(await revisionsOf(q)).toHaveLength(1);
    const winners = reports.filter((_, i) => results[i].status === "resolved");
    expect(winners).toHaveLength(1);
    for (const r of reports) {
      const won = winners.includes(r);
      expect(await statusOf(r.reportId)).toBe(won ? "applied" : "pending");
      expect(await reporterCounters(r.userId)).toEqual(won ? { resolved: 1, accurate: 1 } : { resolved: 0, accurate: 0 });
    }
  });

  it("stays consistent when an answer is added while the question is pulled from another report", async () => {
    for (let round = 0; round < 5; round++) {
      const q = await createQuestion("z");
      const adding = await createReport({ questionId: q, type: "alt_answer_valid", userTypedAnswer: "bahar" });
      const pulling = await createReport({ questionId: q, type: "bad_clue" });
      const moderators = [await createUser(), await createUser()];

      const [added, pulled] = await Promise.all([
        addAnswerFromReport({ reportId: adding.reportId, moderatorId: moderators[0], source: { kind: "typed" } }),
        pullQuestion({ reportId: pulling.reportId, moderatorId: moderators[1], target: "quarantined" }),
      ]);

      // No deadlock, no error; whichever order they ran in, every report is settled at most once and
      // the revisions name exactly the reports that ended up applied.
      expect(pulled.status).toBe("resolved");
      expect(["resolved", "already_resolved"]).toContain(added.status);
      const applied: number[] = [];
      for (const { reportId, userId } of [adding, pulling]) {
        const status = await statusOf(reportId);
        expect(["applied", "pending"]).toContain(status);
        if (status === "applied") applied.push(reportId);

        // The added answer bears out its own report; a pull that closed it as a sibling does not.
        const boreOut =
          reportId === pulling.reportId || added.status === "resolved";
        expect(await reporterCounters(userId)).toEqual(
          status === "pending"
            ? { resolved: 0, accurate: 0 }
            : { resolved: 1, accurate: boreOut ? 1 : 0 },
        );
      }
      const named = (await revisionsOf(q)).flatMap((r) => r.sourceReportIds).sort((a, b) => a - b);
      expect(named).toEqual(applied.sort((a, b) => a - b));
    }
  });

  it("answers not_found for a report that does not exist", async () => {
    expect(
      await addAnswerFromReport({ reportId: 2_000_000_000, moderatorId: await createUser(), source: { kind: "typed" } }),
    ).toEqual({ status: "not_found" });
  });

  it("does not add an answer for a report someone else already settled", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q, status: "rejected", userTypedAnswer: "bahar" });

    const result = await addAnswerFromReport({ reportId, moderatorId: await createUser(), source: { kind: "typed" } });

    expect(result).toEqual({ status: "already_resolved" });
    expect(await answersOf(q)).toHaveLength(1);
    expect(await revisionsOf(q)).toEqual([]);
  });
});

describe("pullQuestion — the confirmed number of reports", () => {
  /** A question with `n` pending reports of different types, from different reporters. */
  async function questionWithPending(n: number) {
    const q = await createQuestion("z");
    const types = ["bad_clue", "wrong_answer", "inappropriate", "alt_answer_valid"] as const;
    const reports = [];
    for (let i = 0; i < n; i++) {
      reports.push(await createReport({ questionId: q, type: types[i % types.length] }));
    }
    return { q, reports };
  }

  async function assertNothingResolved(q: number, reports: { reportId: number; userId: string }[]) {
    for (const { reportId, userId } of reports) {
      const row = await rowOf(reportId);
      expect(row.status).toBe("pending");
      expect(row.resolvedAt).toBeNull();
      expect(row.resolvedByUserId).toBeNull();
      expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
    }
    expect(await questionStatusOf(q)).toBe("draft");
    expect(await revisionsOf(q)).toEqual([]);
  }

  it("pulls when the number confirmed is the number that closes, and closes exactly that many", async () => {
    const { q, reports } = await questionWithPending(3);

    const result = await pullQuestion({
      reportId: reports[1].reportId,
      moderatorId: await createUser(),
      target: "quarantined",
      expectedCloseCount: 3,
    });

    expect(result.status).toBe("resolved");
    expect(result.status === "resolved" && result.closedReportIds).toHaveLength(3);
    expect(await questionStatusOf(q)).toBe("quarantined");
  });

  it("pulls a question with a single pending report when 1 was confirmed", async () => {
    const { reports } = await questionWithPending(1);

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "retired",
      expectedCloseCount: 1,
    });

    expect(result.status === "resolved" && result.closedReportIds).toEqual([reports[0].reportId]);
  });

  it("resolves nothing when more reports are pending than were confirmed, and says how many there are", async () => {
    // The moderator was told 2; a third report arrived after the page was loaded.
    const { q, reports } = await questionWithPending(3);

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "quarantined",
      expectedCloseCount: 2,
    });

    expect(result).toEqual({ status: "close_count_changed", closeCount: 3 });
    await assertNothingResolved(q, reports);
  });

  it("resolves nothing when fewer reports are pending than were confirmed, and says how many there are", async () => {
    // The moderator was told 3; another moderator resolved one since.
    const { q, reports } = await questionWithPending(3);
    await db.update(questionReports).set({ status: "rejected" }).where(eq(questionReports.id, reports[2].reportId));

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "quarantined",
      expectedCloseCount: 3,
    });

    expect(result).toEqual({ status: "close_count_changed", closeCount: 2 });
    expect(await statusOf(reports[0].reportId)).toBe("pending");
    expect(await statusOf(reports[1].reportId)).toBe("pending");
    expect(await statusOf(reports[2].reportId)).toBe("rejected");
    expect(await questionStatusOf(q)).toBe("draft");
    expect(await revisionsOf(q)).toEqual([]);
  });

  it("succeeds when asked again with the number it reported", async () => {
    const { q, reports } = await questionWithPending(3);
    const moderator = await createUser();
    const first = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: moderator,
      target: "quarantined",
      expectedCloseCount: 2,
    });
    expect(first.status).toBe("close_count_changed");

    const second = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: moderator,
      target: "quarantined",
      expectedCloseCount: first.status === "close_count_changed" ? first.closeCount : 0,
    });

    expect(second.status).toBe("resolved");
    expect(await revisionsOf(q)).toHaveLength(1);
  });

  it("makes no check when no number is given", async () => {
    const { q, reports } = await questionWithPending(3);

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "quarantined",
    });

    expect(result.status === "resolved" && result.closedReportIds).toHaveLength(3);
    expect(await questionStatusOf(q)).toBe("quarantined");
  });

  it("still says the question is already in that status, whatever number was confirmed", async () => {
    const { q, reports } = await questionWithPending(2);
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, q));

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "quarantined",
      expectedCloseCount: 99,
    });

    expect(result).toEqual({ status: "already_in_status", currentStatus: "quarantined" });
  });

  it("still says the report was already resolved, whatever number was confirmed", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q, status: "rejected" });

    const result = await pullQuestion({
      reportId,
      moderatorId: await createUser(),
      target: "quarantined",
      expectedCloseCount: 99,
    });

    expect(result).toEqual({ status: "already_resolved" });
  });

  it("closes exactly the confirmed number, or nothing, when a sibling is rejected at the same moment", async () => {
    for (let round = 0; round < 5; round++) {
      const { q, reports } = await questionWithPending(3);
      const moderators = [await createUser(), await createUser()];

      const [pull] = await Promise.all([
        pullQuestion({
          reportId: reports[0].reportId,
          moderatorId: moderators[0],
          target: "quarantined",
          expectedCloseCount: 3,
        }),
        rejectReport({ reportId: reports[2].reportId, moderatorId: moderators[1] }),
      ]);

      if (pull.status === "resolved") {
        // The pull got there first: what it closed is what it was told.
        expect(pull.closedReportIds).toHaveLength(3);
        expect(await questionStatusOf(q)).toBe("quarantined");
      } else {
        // The rejection got there first: the pull saw 2, not 3, and closed nothing.
        expect(pull).toEqual({ status: "close_count_changed", closeCount: 2 });
        expect(await questionStatusOf(q)).toBe("draft");
        expect(await revisionsOf(q)).toEqual([]);
        expect(await statusOf(reports[0].reportId)).toBe("pending");
        expect(await statusOf(reports[1].reportId)).toBe("pending");
      }
    }
  });
});

describe("pullQuestion — the report it starts from is credited by its type", () => {
  const VINDICATED = ["bad_clue", "wrong_answer", "inappropriate"] as const;

  it.each(VINDICATED)("%s: applied, resolved and accurate", async (type) => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, type });

    const result = await pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" });

    expect(result.status).toBe("resolved");
    const row = await rowOf(reportId);
    expect(row.status).toBe("applied");
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("alt_answer_valid: still applied and resolved, but not accurate — pulling the question does not bear out 'my answer was valid too'", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId, userId } = await createReport({ questionId: q, type: "alt_answer_valid" });

    const result = await pullQuestion({ reportId, moderatorId: moderator, target: "quarantined" });

    expect(result.status).toBe("resolved");
    const row = await rowOf(reportId);
    expect(row.status).toBe("applied");
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
    expect(await reporterCounters(userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("does not depend on which report the moderator clicked, only on that report's type", async () => {
    const q = await createQuestion("z");
    const alt = await createReport({ questionId: q, type: "alt_answer_valid" });
    const clue = await createReport({ questionId: q, type: "bad_clue" });

    // Started from the alt_answer_valid report: it is not credited, even though it was the trigger,
    // and the bad_clue report it closed alongside IS, even though it was not.
    await pullQuestion({ reportId: alt.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect(await reporterCounters(alt.userId)).toEqual({ resolved: 1, accurate: 0 });
    expect(await reporterCounters(clue.userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("counts the trigger's reporter once for the trigger, however many other reports they filed", async () => {
    const q = await createQuestion("z");
    const trigger = await createReport({ questionId: q, type: "wrong_answer" });
    await createReport({ questionId: q, userId: trigger.userId, type: "alt_answer_valid" });

    await pullQuestion({ reportId: trigger.reportId, moderatorId: await createUser(), target: "retired" });

    // Two reports resolved; the wrong_answer one is borne out, the alt_answer_valid one is not.
    expect(await reporterCounters(trigger.userId)).toEqual({ resolved: 2, accurate: 1 });
  });

  it("does not credit anything to the reporter of a pull that resolves nothing", async () => {
    const q = await createQuestion("z");
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, q));
    const { reportId, userId } = await createReport({ questionId: q, type: "bad_clue" });

    const result = await pullQuestion({ reportId, moderatorId: await createUser(), target: "retired" });

    expect(result.status).toBe("already_in_status");
    expect(await reporterCounters(userId)).toEqual({ resolved: 0, accurate: 0 });
  });

  it("does not change what Reject and Add answer credit", async () => {
    const q = await createQuestion("z");
    const rejected = await createReport({ questionId: q, type: "bad_clue" });
    const added = await createReport({ questionId: q, type: "alt_answer_valid", userTypedAnswer: "bahar" });

    await rejectReport({ reportId: rejected.reportId, moderatorId: await createUser() });
    await addAnswerFromReport({ reportId: added.reportId, moderatorId: await createUser(), source: { kind: "typed" } });

    expect(await reporterCounters(rejected.userId)).toEqual({ resolved: 1, accurate: 0 });
    expect(await reporterCounters(added.userId)).toEqual({ resolved: 1, accurate: 1 });
  });
});

describe("pullQuestion — the other reports it closes are credited by their own type", () => {
  const ALL_TYPES = ["bad_clue", "wrong_answer", "inappropriate", "alt_answer_valid"] as const;

  it.each(ALL_TYPES)("%s as a report the pull closes alongside: applied, resolved, accurate only if its type is borne out", async (type) => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const trigger = await createReport({ questionId: q, type: "bad_clue" });
    // The trigger is bad_clue, so a sibling of that type is a different reporter's second report.
    const sibling = await createReport({ questionId: q, type: type === "bad_clue" ? "wrong_answer" : type });
    const siblingType = type === "bad_clue" ? "wrong_answer" : type;

    await pullQuestion({ reportId: trigger.reportId, moderatorId: moderator, target: "quarantined" });

    const row = await rowOf(sibling.reportId);
    expect(row.status).toBe("applied");
    expect(row.resolvedByUserId).toBe(moderator);
    expect(row.resolvedAt).not.toBeNull();
    expect(await reporterCounters(sibling.userId)).toEqual({
      resolved: 1,
      accurate: PULL_VINDICATES[siblingType] ? 1 : 0,
    });
  });

  it("does not credit a closed alt_answer_valid report, and does credit the others, when it is the trigger", async () => {
    const q = await createQuestion("z");
    const alt = await createReport({ questionId: q, type: "alt_answer_valid" });
    const clue = await createReport({ questionId: q, type: "bad_clue" });
    const answer = await createReport({ questionId: q, type: "wrong_answer" });
    const content = await createReport({ questionId: q, type: "inappropriate" });

    await pullQuestion({ reportId: alt.reportId, moderatorId: await createUser(), target: "retired" });

    expect(await reporterCounters(alt.userId)).toEqual({ resolved: 1, accurate: 0 });
    expect(await reporterCounters(clue.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await reporterCounters(answer.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await reporterCounters(content.userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("credits the same whichever of the pending reports the pull starts from", async () => {
    const outcomes: string[] = [];

    for (const triggerType of ALL_TYPES) {
      const q = await createQuestion("z");
      const reports = new Map<(typeof ALL_TYPES)[number], { reportId: number; userId: string }>();
      for (const type of ALL_TYPES) reports.set(type, await createReport({ questionId: q, type }));

      await pullQuestion({
        reportId: reports.get(triggerType)!.reportId,
        moderatorId: await createUser(),
        target: "quarantined",
      });

      const counters: Record<string, unknown> = {};
      for (const type of ALL_TYPES) counters[type] = await reporterCounters(reports.get(type)!.userId);
      outcomes.push(JSON.stringify(counters));
    }

    // Four different triggers, one outcome: only the types decide.
    expect(new Set(outcomes).size).toBe(1);
    expect(JSON.parse(outcomes[0])).toEqual({
      bad_clue: { resolved: 1, accurate: 1 },
      wrong_answer: { resolved: 1, accurate: 1 },
      inappropriate: { resolved: 1, accurate: 1 },
      alt_answer_valid: { resolved: 1, accurate: 0 },
    });
  });

  it("gives a reporter who reports every type on a question accuracy for the three that a pull bears out, not four", async () => {
    const q = await createQuestion("z");
    const first = await createReport({ questionId: q, type: "bad_clue" });
    for (const type of ["wrong_answer", "inappropriate", "alt_answer_valid"] as const) {
      await createReport({ questionId: q, userId: first.userId, type });
    }

    await pullQuestion({ reportId: first.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect(await reporterCounters(first.userId)).toEqual({ resolved: 4, accurate: 3 });
  });

  it("closes every one of them as applied, whatever it is credited", async () => {
    const q = await createQuestion("z");
    const reports = [];
    for (const type of ALL_TYPES) reports.push(await createReport({ questionId: q, type }));

    await pullQuestion({ reportId: reports[3].reportId, moderatorId: await createUser(), target: "retired" });

    for (const { reportId } of reports) expect(await statusOf(reportId)).toBe("applied");
  });
});
