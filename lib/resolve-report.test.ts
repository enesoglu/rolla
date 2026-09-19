// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { questionReports } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  dbNow,
  HOUR_MS,
  skewAppClock,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { claimReport, explainMissedClaim } from "./resolve-report";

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
