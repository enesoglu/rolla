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
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { claimReport, explainMissedClaim } from "./resolve-report";

beforeAll(warmPool);
afterEach(cleanupFixtures);

const claimInOwnTransaction = (reportId: number, status: "applied" | "rejected" = "applied") =>
  db.transaction((tx) => claimReport(tx, reportId, status));

async function statusOf(reportId: number) {
  const [row] = await db
    .select({ status: questionReports.status })
    .from(questionReports)
    .where(eq(questionReports.id, reportId));
  return row?.status;
}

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

    await expect(
      db.transaction(async (tx) => {
        await claimReport(tx, reportId, "applied");
        throw new Error("something later in the transaction failed");
      }),
    ).rejects.toThrow("something later");

    expect(await statusOf(reportId)).toBe("pending");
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
