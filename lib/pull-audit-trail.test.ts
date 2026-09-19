// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questionRevisions, users } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { PULL_VINDICATES } from "./report-credit";
import { pullQuestion } from "./resolve-report";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/**
 * `question_revisions.source_report_ids` is the AUDIT TRAIL: which reports a
 * change answered, so a member's contributions can be found and undone later.
 * It is not a reward ledger. Whether a closed report also earned accuracy credit
 * (lib/report-credit.ts) is a different question with a different answer, and
 * must never change what this list contains: every report the pull closed is in
 * it, credited or not.
 */

const TYPES = ["bad_clue", "wrong_answer", "inappropriate", "alt_answer_valid"] as const;

async function revisionsOf(questionId: number) {
  return db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId));
}

async function counters(userId: string) {
  const [row] = await db
    .select({ resolved: users.reportsResolved, accurate: users.reportsAccurate })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

describe("a pull's revision lists every report it closed", () => {
  it("names all of them, including the ones that earned no accuracy credit", async () => {
    const q = await createQuestion("z");
    const reports = [];
    for (const type of TYPES) reports.push(await createReport({ questionId: q, type }));

    await pullQuestion({ reportId: reports[0].reportId, moderatorId: await createUser(), target: "quarantined" });

    const [revision] = await revisionsOf(q);
    expect(revision.sourceReportIds).toEqual(reports.map((r) => r.reportId).sort((a, b) => a - b));
    // Not every one of them was credited: the audit trail is wider than the credit.
    expect(await counters(reports[3].userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("names a closed alt_answer_valid report even when it is the only one and earns nothing", async () => {
    const q = await createQuestion("z");
    const { reportId, userId } = await createReport({ questionId: q, type: "alt_answer_valid" });

    await pullQuestion({ reportId, moderatorId: await createUser(), target: "retired" });

    const [revision] = await revisionsOf(q);
    expect(revision.sourceReportIds).toEqual([reportId]);
    expect(await counters(userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("names the trigger, credited or not, together with the reports it closed", async () => {
    const q = await createQuestion("z");
    const alt = await createReport({ questionId: q, type: "alt_answer_valid" });
    const clue = await createReport({ questionId: q, type: "bad_clue" });

    await pullQuestion({ reportId: alt.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect((await revisionsOf(q))[0].sourceReportIds).toEqual(
      [alt.reportId, clue.reportId].sort((a, b) => a - b),
    );
  });

  it("is one revision for the whole pull, however many reports it closed and however they were credited", async () => {
    const q = await createQuestion("z");
    const reports = [];
    for (const type of TYPES) reports.push(await createReport({ questionId: q, type }));

    await pullQuestion({ reportId: reports[2].reportId, moderatorId: await createUser(), target: "retired" });

    expect(await revisionsOf(q)).toHaveLength(1);
  });

  it("lists each report once, in ascending order, even when one reporter filed several", async () => {
    const q = await createQuestion("z");
    const first = await createReport({ questionId: q, type: "bad_clue" });
    const second = await createReport({ questionId: q, userId: first.userId, type: "alt_answer_valid" });
    const third = await createReport({ questionId: q, userId: first.userId, type: "inappropriate" });

    await pullQuestion({ reportId: third.reportId, moderatorId: await createUser(), target: "quarantined" });

    const ids = (await revisionsOf(q))[0].sourceReportIds;
    expect(ids).toEqual([first.reportId, second.reportId, third.reportId].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("leaves out reports that were already settled: they were not closed by this pull", async () => {
    const q = await createQuestion("z");
    const pending = await createReport({ questionId: q, type: "bad_clue" });
    await createReport({ questionId: q, type: "wrong_answer", status: "rejected" });
    await createReport({ questionId: q, type: "inappropriate", status: "applied" });

    await pullQuestion({ reportId: pending.reportId, moderatorId: await createUser(), target: "quarantined" });

    expect((await revisionsOf(q))[0].sourceReportIds).toEqual([pending.reportId]);
  });

  it("names exactly the reports the pull reports having closed", async () => {
    const q = await createQuestion("z");
    const reports = [];
    for (const type of TYPES) reports.push(await createReport({ questionId: q, type }));

    const result = await pullQuestion({
      reportId: reports[0].reportId,
      moderatorId: await createUser(),
      target: "retired",
    });

    expect(result.status).toBe("resolved");
    expect((await revisionsOf(q))[0].sourceReportIds).toEqual(
      result.status === "resolved" ? result.closedReportIds : [],
    );
  });

  it("does not depend on the credit rule: it holds whatever a type would earn", async () => {
    // Every type appears in the list whether or not pulling a question bears it out.
    const q = await createQuestion("z");
    const reports = [];
    for (const type of TYPES) reports.push({ type, ...(await createReport({ questionId: q, type })) });

    await pullQuestion({ reportId: reports[1].reportId, moderatorId: await createUser(), target: "quarantined" });

    const ids = (await revisionsOf(q))[0].sourceReportIds;
    for (const { type, reportId } of reports) {
      expect(ids, `${type} (${PULL_VINDICATES[type] ? "credited" : "not credited"})`).toContain(reportId);
    }
  });

  it("leaves the revision's other fields as they were: the change, and who made it", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    const { reportId } = await createReport({ questionId: q, type: "bad_clue" });

    await pullQuestion({ reportId, moderatorId: moderator, target: "retired" });

    expect((await revisionsOf(q))[0]).toMatchObject({
      type: "status_changed",
      before: { status: "draft" },
      after: { status: "retired" },
      appliedByUserId: moderator,
      revertedAt: null,
    });
  });
});
