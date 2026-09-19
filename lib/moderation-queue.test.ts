// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questionReports } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  RIGHT,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { getPendingQueue } from "./moderation-queue";
import type { QueueGroup } from "./queue-grouping";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/** The dev database holds real pending reports too; look at the fixture questions only. */
const only = (groups: QueueGroup[], questionIds: number[]) =>
  groups.filter((g) => questionIds.includes(g.questionId));

describe("getPendingQueue — type filter", () => {
  it("returns only reports of the requested type", async () => {
    const q1 = await createQuestion("z");
    const q2 = await createQuestion("y");
    await createReport({ questionId: q1, type: "bad_clue" });
    await createReport({ questionId: q1, type: "alt_answer_valid" });
    await createReport({ questionId: q2, type: "wrong_answer" });

    const groups = only(await getPendingQueue({ type: "bad_clue" }), [q1, q2]);

    expect(groups.map((g) => g.questionId)).toEqual([q1]);
    expect(groups[0].reports.map((r) => r.type)).toEqual(["bad_clue"]);
  });

  it("drops a question from the queue when none of its reports match", async () => {
    const q1 = await createQuestion("z");
    await createReport({ questionId: q1, type: "inappropriate" });

    const groups = only(await getPendingQueue({ type: "bad_clue" }), [q1]);

    expect(groups).toEqual([]);
  });

  it("returns every type when no filter is given", async () => {
    const q1 = await createQuestion("z");
    await createReport({ questionId: q1, type: "bad_clue" });
    await createReport({ questionId: q1, type: "alt_answer_valid" });

    const groups = only(await getPendingQueue(), [q1]);

    expect(groups).toHaveLength(1);
    expect(groups[0].reports.map((r) => r.type).sort()).toEqual(["alt_answer_valid", "bad_clue"]);
  });
});

describe("getPendingQueue — only pending reports", () => {
  it("returns pending reports and leaves out every resolved status", async () => {
    const q = await createQuestion("z");
    const pending = await createReport({ questionId: q, type: "bad_clue", status: "pending" });
    await createReport({ questionId: q, type: "wrong_answer", status: "applied" });
    await createReport({ questionId: q, type: "inappropriate", status: "rejected" });
    await createReport({ questionId: q, type: "alt_answer_valid", status: "reverted" });

    const groups = only(await getPendingQueue(), [q]);

    expect(groups).toHaveLength(1);
    expect(groups[0].reports.map((r) => r.reportId)).toEqual([pending.reportId]);
  });

  it("drops a question once its last pending report is resolved", async () => {
    const q = await createQuestion("z");
    const { reportId } = await createReport({ questionId: q });
    expect(only(await getPendingQueue(), [q])).toHaveLength(1);

    await db.update(questionReports).set({ status: "applied" }).where(eq(questionReports.id, reportId));

    expect(only(await getPendingQueue(), [q])).toEqual([]);
  });

  it("keeps a question in the queue while any of its reports is still pending", async () => {
    const q = await createQuestion("z");
    const first = await createReport({ questionId: q, type: "bad_clue" });
    const second = await createReport({ questionId: q, type: "wrong_answer" });

    await db
      .update(questionReports)
      .set({ status: "rejected" })
      .where(eq(questionReports.id, first.reportId));

    const groups = only(await getPendingQueue(), [q]);
    expect(groups.map((g) => g.reports.map((r) => r.reportId))).toEqual([[second.reportId]]);
  });

  it("returns what the moderator needs on each row", async () => {
    const q = await createQuestion("i");
    const reporter = await createUser();
    const { reportId } = await createReport({
      questionId: q,
      userId: reporter,
      type: "alt_answer_valid",
      note: null,
      userTypedAnswer: "zeytinyağı",
      weightAtReport: 0.8,
    });

    const [group] = only(await getPendingQueue(), [q]);

    expect(group).toMatchObject({
      questionId: q,
      letter: "i",
      clue: "test ipucu",
      canonicalAnswer: RIGHT,
    });
    expect(group.reports).toEqual([
      expect.objectContaining({
        reportId,
        type: "alt_answer_valid",
        note: null,
        userTypedAnswer: "zeytinyağı",
        weightAtReport: 0.8,
      }),
    ]);
  });

  it("lists the question with the newest pending report first", async () => {
    const older = await createQuestion("z");
    const newer = await createQuestion("y");
    await createReport({ questionId: older, createdAt: new Date("2030-01-01T10:00:00Z") });
    await createReport({ questionId: newer, createdAt: new Date("2030-01-01T11:00:00Z") });

    const groups = only(await getPendingQueue(), [older, newer]);

    expect(groups.map((g) => g.questionId)).toEqual([newer, older]);
  });
});
