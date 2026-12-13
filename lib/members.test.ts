// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questionReviews, users } from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createUser,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import {
  listMembers,
  memberDisplayName,
  parseMemberFilter,
  parseMemberId,
  parseMemberPage,
  type MemberRow,
} from "./members";
import { MEMBER_LIST_THRESHOLDS } from "./moderation-thresholds";

beforeAll(warmPool);
afterEach(cleanupFixtures);

describe("memberDisplayName — never leaks e-mail when a name exists", () => {
  it("returns the trimmed name when a name is present and ignores the e-mail", () => {
    expect(
      memberDisplayName({
        id: "u1",
        name: "  Deniz K. ",
        email: "deniz.private@example.com",
      }),
    ).toBe("Deniz K.");
  });

  it("falls back to e-mail only when name is null or blank, and to id when both are absent", () => {
    expect(memberDisplayName({ id: "u1", name: null, email: "adsiz@example.com" })).toBe(
      "adsiz@example.com",
    );
    expect(memberDisplayName({ id: "u1", name: "   ", email: "adsiz@example.com" })).toBe(
      "adsiz@example.com",
    );
    expect(memberDisplayName({ id: "u1", name: null, email: null })).toBe("u1");
  });
});

describe("URL parameter parsers", () => {
  it("defaults parseMemberFilter to low_accuracy unless herkes or all is given", () => {
    expect(parseMemberFilter(undefined)).toBe("low_accuracy");
    expect(parseMemberFilter("dusuk-isabet")).toBe("low_accuracy");
    expect(parseMemberFilter("nonsense")).toBe("low_accuracy");
    expect(parseMemberFilter(["herkes"])).toBe("low_accuracy");
    expect(parseMemberFilter("herkes")).toBe("all");
    expect(parseMemberFilter("all")).toBe("all");
  });

  it("parses 1-based page numbers and falls back to 1 on bad input", () => {
    expect(parseMemberPage(undefined)).toBe(1);
    expect(parseMemberPage("1")).toBe(1);
    expect(parseMemberPage("3")).toBe(3);
    expect(parseMemberPage("0")).toBe(1);
    expect(parseMemberPage("-2")).toBe(1);
    expect(parseMemberPage("abc")).toBe(1);
    expect(parseMemberPage(["2"])).toBe(1);
    expect(parseMemberPage("999999999999")).toBe(1);
  });

  it("validates text member ids", () => {
    expect(parseMemberId("u1")).toBe("u1");
    expect(parseMemberId("answer-test-123")).toBe("answer-test-123");
    expect(parseMemberId("")).toBeNull();
    expect(parseMemberId(" u1")).toBeNull();
    expect(parseMemberId("u1 ")).toBeNull();
    expect(parseMemberId("x".repeat(256))).toBeNull();
  });
});

describe("listMembers — database filtering, fields and pagination", () => {
  it("default low_accuracy filter includes only resolved >= 10 and accuracy < 40%, sorted worst first", async () => {
    const worst = await createUser();
    const low = await createUser();
    const boundary40 = await createUser();
    const tooFew = await createUser();
    const highAcc = await createUser();

    const revokedDate = new Date("2026-11-01T10:00:00Z");

    await db
      .update(users)
      .set({
        name: "Deniz K.",
        email: "deniz.secret@localhost",
        reportsResolved: 21,
        reportsAccurate: 6, // ~28.6% -> included
        trustScore: 0.31,
      })
      .where(eq(users.id, worst));

    await db
      .update(users)
      .set({
        name: null,
        reportsResolved: 10,
        reportsAccurate: 3, // 30% -> included
        trustScore: 0.38,
        contributionsRevokedAt: revokedDate,
      })
      .where(eq(users.id, low));

    await db
      .update(users)
      .set({
        name: "Tam Kırk",
        reportsResolved: 10,
        reportsAccurate: 4, // 40.0% -> excluded (must be strictly below 40%)
      })
      .where(eq(users.id, boundary40));

    await db
      .update(users)
      .set({
        name: "Az Örnek",
        reportsResolved: 9,
        reportsAccurate: 0, // 0% but < 10 resolved -> excluded
      })
      .where(eq(users.id, tooFew));

    await db
      .update(users)
      .set({
        name: "İyi Üye",
        reportsResolved: 20,
        reportsAccurate: 18, // 90% -> excluded
      })
      .where(eq(users.id, highAcc));

    // Give `worst` two reviews to verify reviewCount aggregation.
    const q1 = await createQuestion("a");
    const q2 = await createQuestion("b");
    await db.insert(questionReviews).values([
      { questionId: q1, userId: worst, verdict: "broken" },
      { questionId: q2, userId: worst, verdict: "sound" },
    ]);

    const fixtureSet = new Set([worst, low, boundary40, tooFew, highAcc]);

    // Read under a single repeatable-read snapshot so parallel test files creating or
    // deleting their own users cannot shift row offsets mid-scan.
    const oursInLow = await db.transaction(async (tx) => {
      await tx.execute(sql`set transaction isolation level repeatable read`);

      const found: MemberRow[] = [];
      for (let page = 1; ; page++) {
        const result = await listMembers({ page, executor: tx });
        expect(result.filter).toBe("low_accuracy");
        for (const row of result.rows) {
          if (fixtureSet.has(row.userId)) found.push(row);
        }
        if (page >= result.totalPages || result.rows.length === 0) break;
      }
      return found;
    });

    // Only `worst` and `low` qualify, in worst-first order; boundary40, tooFew and highAcc are excluded.
    expect(oursInLow.map((r) => r.userId)).toEqual([worst, low]);

    const worstRow = oursInLow[0];
    expect(worstRow.displayName).toBe("Deniz K.");
    expect(JSON.stringify(worstRow)).not.toContain("deniz.secret@localhost");
    expect(worstRow.reportsResolved).toBe(21);
    expect(worstRow.reportsAccurate).toBe(6);
    expect(worstRow.trustScore).toBeCloseTo(0.31, 2);
    expect(worstRow.reviewCount).toBe(2);
    expect(worstRow.contributionsRevokedAt).toBeNull();

    const lowRow = oursInLow[1];
    expect(lowRow.displayName).toBe(`${low}@localhost`);
    expect(lowRow.reviewCount).toBe(0);
    expect(lowRow.contributionsRevokedAt?.toISOString()).toBe(revokedDate.toISOString());
  });

  it("all filter paginates at 50 per page and yields each own member once across pages", async () => {
    expect(MEMBER_LIST_THRESHOLDS.pageSize).toBe(50);

    const createdIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      createdIds.push(await createUser());
    }
    const fixtureSet = new Set(createdIds);

    await db.transaction(async (tx) => {
      await tx.execute(sql`set transaction isolation level repeatable read`);

      const seenOwn = new Set<string>();
      const pagesWithOwn = new Set<number>();

      for (let page = 1; seenOwn.size < fixtureSet.size; page++) {
        const pageResult = await listMembers({ filter: "all", page, executor: tx });
        expect(pageResult.filter).toBe("all");
        expect(pageResult.pageSize).toBe(50);
        expect(pageResult.rows.length).toBeGreaterThan(0);
        expect(pageResult.rows.length).toBeLessThanOrEqual(50);
        if (page === 1) {
          expect(pageResult.rows.length).toBe(50);
        }

        for (const row of pageResult.rows) {
          if (fixtureSet.has(row.userId)) {
            expect(seenOwn.has(row.userId)).toBe(false);
            seenOwn.add(row.userId);
            pagesWithOwn.add(page);
          }
        }
      }

      expect(seenOwn.size).toBe(fixtureSet.size);
      expect(pagesWithOwn.size).toBeGreaterThanOrEqual(2);
    });
  });
});
