// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { POST as addAnswerRoute } from "../app/api/moderasyon/reports/[id]/add-answer/route";
import { POST as pullRoute } from "../app/api/moderasyon/reports/[id]/pull/route";
import { POST as rejectRoute } from "../app/api/moderasyon/reports/[id]/reject/route";
import { auth } from "../auth";
import { questionReports, users } from "../db/schema";
import { db } from "../lib/db";
import type { ReportType } from "../lib/moderation-types";
import { PULL_VINDICATES } from "../lib/report-credit";
import { pullQuestion } from "../lib/resolve-report";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  warmPool,
} from "./support/db-fixtures";

/**
 * Who earns `reports_accurate` when a question is pulled. The rule (see
 * lib/report-credit.ts): every closed report counts as resolved; it counts as
 * accurate only when pulling the question bears out what its type claims — a
 * bad clue, a wrong accepted answer, inappropriate content — and never for
 * 'my answer was valid too'. Which report the moderator started from decides
 * nothing.
 */

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeAll(warmPool);
beforeEach(async () => {
  authMock.mockReset();
  authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
});
afterEach(cleanupFixtures);

async function counters(userId: string) {
  const [row] = await db
    .select({ resolved: users.reportsResolved, accurate: users.reportsAccurate })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

async function pullVia(reportId: number, status: "quarantined" | "retired" = "quarantined") {
  const request = new Request(`http://localhost/api/moderasyon/reports/${reportId}/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  return pullRoute(request, { params: Promise.resolve({ id: String(reportId) }) });
}

/** A question with two pending reports, filed by two different players. */
async function twoReports(first: ReportType, second: ReportType) {
  const q = await createQuestion("z");
  const a = await createReport({ questionId: q, type: first });
  const b = await createReport({ questionId: q, type: second });
  return { q, a, b };
}

describe("a question with two pending reports is pulled", () => {
  it("credits the report that claims a problem and not the alt_answer_valid one, starting from the problem report", async () => {
    const { a, b } = await twoReports("bad_clue", "alt_answer_valid");

    const response = await pullVia(a.reportId);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "resolved" });
    expect(await counters(a.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await counters(b.userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("credits them the same when the pull starts from the alt_answer_valid report instead", async () => {
    const { a, b } = await twoReports("bad_clue", "alt_answer_valid");

    await pullVia(b.reportId);

    expect(await counters(a.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await counters(b.userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it.each([
    ["bad_clue", "wrong_answer"],
    ["wrong_answer", "inappropriate"],
    ["inappropriate", "bad_clue"],
  ] as const)("credits both when both claim a problem with the question (%s, %s)", async (first, second) => {
    const { a, b } = await twoReports(first, second);

    await pullVia(a.reportId);

    expect(await counters(a.userId)).toEqual({ resolved: 1, accurate: 1 });
    expect(await counters(b.userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("credits neither when both are alt_answer_valid: pulling the question bears out neither", async () => {
    const q = await createQuestion("z");
    const a = await createReport({ questionId: q, type: "alt_answer_valid" });
    const b = await createReport({ questionId: q, type: "alt_answer_valid" });

    await pullVia(b.reportId);

    expect(await counters(a.userId)).toEqual({ resolved: 1, accurate: 0 });
    expect(await counters(b.userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("raises every reporter's reports_resolved, whatever the types", async () => {
    const { a, b } = await twoReports("inappropriate", "alt_answer_valid");

    await pullVia(a.reportId, "retired");

    expect((await counters(a.userId)).resolved).toBe(1);
    expect((await counters(b.userId)).resolved).toBe(1);
  });

  it("credits by type whichever way round the two were filed and whichever one starts the pull", async () => {
    for (const [first, second] of [
      ["bad_clue", "alt_answer_valid"],
      ["alt_answer_valid", "bad_clue"],
    ] as const) {
      for (const startWith of ["a", "b"] as const) {
        const pair = await twoReports(first, second);

        await pullVia(pair[startWith].reportId);

        expect(await counters(pair.a.userId), `${first}/${second} from ${startWith}`).toEqual({
          resolved: 1,
          accurate: PULL_VINDICATES[first] ? 1 : 0,
        });
        expect(await counters(pair.b.userId), `${first}/${second} from ${startWith}`).toEqual({
          resolved: 1,
          accurate: PULL_VINDICATES[second] ? 1 : 0,
        });
      }
    }
  });
});

describe("a reporter who reports every question without discrimination", () => {
  it("earns no accuracy from alt_answer_valid reports on questions that get pulled", async () => {
    const reporter = await createUser();
    const questionsPulled = [];
    for (let i = 0; i < 3; i++) {
      const q = await createQuestion("z");
      const report = await createReport({ questionId: q, userId: reporter, type: "alt_answer_valid" });
      questionsPulled.push(report);
    }

    for (const { reportId } of questionsPulled) await pullVia(reportId);

    expect(await counters(reporter)).toEqual({ resolved: 3, accurate: 0 });
  });

  it("is not credited for an alt_answer_valid report just because another player's report on the same question is borne out", async () => {
    const q = await createQuestion("z");
    const indiscriminate = await createReport({ questionId: q, type: "alt_answer_valid" });
    const real = await createReport({ questionId: q, type: "wrong_answer" });

    await pullVia(real.reportId);

    expect(await counters(indiscriminate.userId)).toEqual({ resolved: 1, accurate: 0 });
    expect(await counters(real.userId)).toEqual({ resolved: 1, accurate: 1 });
  });

  it("leaves their reports on other questions pending and uncredited", async () => {
    const reporter = await createUser();
    const pulled = await createQuestion("z");
    const other = await createQuestion("y");
    const onPulled = await createReport({ questionId: pulled, userId: reporter, type: "wrong_answer" });
    const onOther = await createReport({ questionId: other, userId: reporter, type: "wrong_answer" });

    await pullVia(onPulled.reportId);

    const [row] = await db.select().from(questionReports).where(eq(questionReports.id, onOther.reportId));
    expect(row.status).toBe("pending");
    expect(await counters(reporter)).toEqual({ resolved: 1, accurate: 1 });
  });
});

describe("the other actions are credited as they were", () => {
  it("Reject: resolved, never accurate", async () => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, type: "bad_clue" });
    const request = new Request(`http://localhost/api/moderasyon/reports/${r.reportId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    await rejectRoute(request, { params: Promise.resolve({ id: String(r.reportId) }) });

    expect(await counters(r.userId)).toEqual({ resolved: 1, accurate: 0 });
  });

  it("Add answer: resolved and accurate, as before", async () => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, type: "alt_answer_valid", userTypedAnswer: "bahar" });
    const request = new Request(`http://localhost/api/moderasyon/reports/${r.reportId}/add-answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "typed" }),
    });

    await addAnswerRoute(request, { params: Promise.resolve({ id: String(r.reportId) }) });

    expect(await counters(r.userId)).toEqual({ resolved: 1, accurate: 1 });
  });
});

describe("pulls on several questions at once, with the same reporters and different outcomes", () => {
  it("do not deadlock and leave every reporter's counters exactly right", async () => {
    const TYPES: ReportType[] = ["bad_clue", "wrong_answer", "inappropriate", "alt_answer_valid"];

    for (let round = 0; round < 4; round++) {
      const reporters = [await createUser(), await createUser(), await createUser()];
      const expected = new Map(reporters.map((id) => [id, { resolved: 0, accurate: 0 }]));

      // Six questions, each reported by the same three players in a different order and with
      // different types, so transactions credit the same rows with different outcomes.
      const starts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const q = await createQuestion("z");
        const order = [0, 1, 2].map((k) => reporters[(k + i) % 3]);
        for (const [k, userId] of order.entries()) {
          const type = TYPES[(i + k * 2) % TYPES.length];
          const report = await createReport({ questionId: q, userId, type });
          if (k === 0) starts.push(report.reportId);
          const tally = expected.get(userId)!;
          tally.resolved += 1;
          if (PULL_VINDICATES[type]) tally.accurate += 1;
        }
      }

      const moderators = await Promise.all(starts.map(() => createUser()));
      const results = await Promise.all(
        starts.map((reportId, i) =>
          pullQuestion({ reportId, moderatorId: moderators[i], target: "quarantined" }),
        ),
      );

      expect(results.map((r) => r.status)).toEqual(Array(6).fill("resolved"));
      for (const userId of reporters) {
        expect(await counters(userId), `round ${round}`).toEqual(expected.get(userId));
      }
    }
  });
});
