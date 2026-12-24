// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { acceptedAnswers, questionRevisions, users } from "../db/schema";
import { normalizeAnswer } from "../db/normalize";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  createWrongAnswer,
  RIGHT,
  setQuestionStats,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import {
  countReportsByStatus,
  DETAIL_TOP_REJECTED_LIMIT,
  getQuestionDetail,
} from "./moderation-question";

beforeAll(warmPool);
afterEach(cleanupFixtures);

describe("countReportsByStatus", () => {
  it("counts every status, including the ones with no reports", () => {
    expect(
      countReportsByStatus([
        { status: "pending" },
        { status: "pending" },
        { status: "applied" },
      ]),
    ).toEqual({ pending: 2, applied: 1, rejected: 0, reverted: 0 });
  });

  it("is all zeros for no reports", () => {
    expect(countReportsByStatus([])).toEqual({ pending: 0, applied: 0, rejected: 0, reverted: 0 });
  });
});

describe("getQuestionDetail", () => {
  it("returns null for a question that does not exist", async () => {
    expect(await getQuestionDetail(2_000_000_000)).toBeNull();
  });

  it("returns the question with its clue, letter, status and difficulty", async () => {
    const q = await createQuestion("ş");

    const detail = await getQuestionDetail(q);

    expect(detail?.question).toEqual({
      id: q,
      locale: "tr",
      letter: "ş",
      clue: "test ipucu",
      status: "draft",
      difficulty: 2,
    });
  });

  it("lists every accepted answer with the canonical one first", async () => {
    const q = await createQuestion("z");
    // The fixture's seed answer becomes a plain alternative and a newer row is canonical, so
    // "canonical first" cannot be satisfied by insertion order alone.
    await db.update(acceptedAnswers).set({ isCanonical: false }).where(eq(acceptedAnswers.questionId, q));
    await db.insert(acceptedAnswers).values({
      questionId: q,
      answerText: "Zeytinyağı",
      normalizedAnswer: normalizeAnswer("Zeytinyağı"),
      isCanonical: true,
      origin: "moderator",
    });

    const detail = await getQuestionDetail(q);

    expect(detail?.answers.map((a) => [a.answerText, a.isCanonical, a.origin])).toEqual([
      ["Zeytinyağı", true, "moderator"],
      [RIGHT, false, "seed"],
    ]);
  });

  it("reports zero counters for a question that has never been shown", async () => {
    const q = await createQuestion("z");

    const detail = await getQuestionDetail(q);

    expect(detail?.stats).toEqual({ shown: 0, correct: 0, wrong: 0, passed: 0, instantPass: 0 });
    expect(detail?.topRejected).toEqual([]);
    expect(detail?.reports).toEqual([]);
  });

  it("includes reports of every status, newest first", async () => {
    const q = await createQuestion("z");
    const older = await createReport({
      questionId: q,
      type: "bad_clue",
      status: "applied",
      createdAt: new Date("2030-01-01T10:00:00Z"),
    });
    const newer = await createReport({
      questionId: q,
      type: "wrong_answer",
      status: "pending",
      createdAt: new Date("2030-01-01T11:00:00Z"),
    });

    const detail = await getQuestionDetail(q);

    expect(detail?.reports.map((r) => r.reportId)).toEqual([newer.reportId, older.reportId]);
    expect(detail?.reportCounts).toEqual({ pending: 1, applied: 1, rejected: 0, reverted: 0 });
  });

  it("reports zero revisions for a question nobody has changed", async () => {
    const q = await createQuestion("z");

    expect((await getQuestionDetail(q))?.revisions).toEqual([]);
  });

  it("lists the change history newest first, with who applied each change and the reports behind it", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    await db.update(users).set({ name: "Test Moderator" }).where(eq(users.id, moderator));
    const older = await createReport({ questionId: q, type: "alt_answer_valid" });
    const newer = await createReport({ questionId: q, type: "bad_clue" });

    await db.insert(questionRevisions).values({
      questionId: q,
      type: "answer_added",
      after: { answerText: "bahar" },
      sourceReportIds: [older.reportId],
      appliedByUserId: moderator,
      createdAt: new Date("2030-01-01T10:00:00Z"),
    });
    await db.insert(questionRevisions).values({
      questionId: q,
      type: "status_changed",
      before: { status: "draft" },
      after: { status: "quarantined" },
      sourceReportIds: [older.reportId, newer.reportId],
      appliedByUserId: null,
      createdAt: new Date("2030-01-01T11:00:00Z"),
    });

    const detail = await getQuestionDetail(q);

    expect(detail?.revisions.map((r) => r.type)).toEqual(["status_changed", "answer_added"]);
    expect(detail?.revisions[0]).toMatchObject({
      before: { status: "draft" },
      after: { status: "quarantined" },
      sourceReportIds: [older.reportId, newer.reportId],
      appliedBy: null,
      revertedAt: null,
    });
    expect(detail?.revisions[1]).toMatchObject({
      after: { answerText: "bahar" },
      sourceReportIds: [older.reportId],
      appliedBy: "Test Moderator",
    });
  });

  it("falls back to the email when the applier has no name", async () => {
    const q = await createQuestion("z");
    const moderator = await createUser();
    await db.insert(questionRevisions).values({
      questionId: q,
      type: "status_changed",
      before: { status: "draft" },
      after: { status: "retired" },
      appliedByUserId: moderator,
    });

    const detail = await getQuestionDetail(q);

    expect(detail?.revisions[0].appliedBy).toBe(`${moderator}@localhost`);
  });
});

describe("getQuestionDetail — the totals belong to the one question asked for", () => {
  /** Two questions with different data everywhere, so any leakage between them shows. */
  async function twoQuestions() {
    const mine = await createQuestion("z");
    const other = await createQuestion("y");

    await setQuestionStats(mine, { shown: 40, correct: 25, wrong: 9, passed: 6, instantPass: 3 });
    await setQuestionStats(other, { shown: 7, correct: 1, wrong: 2, passed: 4, instantPass: 1 });

    await addRejectedAnswer(mine, "yaz", 12);
    await addRejectedAnswer(mine, "kis", 5);
    await addRejectedAnswer(other, "sonbahar", 99);

    await createReport({ questionId: mine, type: "bad_clue", status: "pending" });
    await createReport({ questionId: mine, type: "wrong_answer", status: "pending" });
    await createReport({ questionId: mine, type: "alt_answer_valid", status: "applied" });
    await createReport({ questionId: mine, type: "inappropriate", status: "rejected" });
    await createReport({ questionId: other, type: "bad_clue", status: "pending" });
    await createReport({ questionId: other, type: "wrong_answer", status: "reverted" });

    await db.insert(questionRevisions).values({ questionId: other, type: "status_changed", after: { status: "retired" } });

    return { mine, other };
  }

  it("returns this question's play counters exactly", async () => {
    const { mine, other } = await twoQuestions();

    expect((await getQuestionDetail(mine))?.stats).toEqual({
      shown: 40,
      correct: 25,
      wrong: 9,
      passed: 6,
      instantPass: 3,
    });
    expect((await getQuestionDetail(other))?.stats).toEqual({
      shown: 7,
      correct: 1,
      wrong: 2,
      passed: 4,
      instantPass: 1,
    });
  });

  it("returns only this question's rejected answers, most repeated first, with their counts", async () => {
    const { mine } = await twoQuestions();

    const detail = await getQuestionDetail(mine);

    expect(detail?.topRejected.map((r) => [r.normalizedAnswer, r.count])).toEqual([
      ["yaz", 12],
      ["kis", 5],
    ]);
  });

  it("returns only this question's reports and counts them by status", async () => {
    const { mine } = await twoQuestions();

    const detail = await getQuestionDetail(mine);

    expect(detail?.reports).toHaveLength(4);
    expect(detail?.reportCounts).toEqual({ pending: 2, applied: 1, rejected: 1, reverted: 0 });
  });

  it("returns no revisions of another question", async () => {
    const { mine, other } = await twoQuestions();

    expect((await getQuestionDetail(mine))?.revisions).toEqual([]);
    expect((await getQuestionDetail(other))?.revisions).toHaveLength(1);
  });

  it("lists at most the configured number of rejected answers, keeping the most repeated", async () => {
    const q = await createQuestion("z");
    const total = DETAIL_TOP_REJECTED_LIMIT + 2;
    for (let i = 1; i <= total; i++) {
      await addRejectedAnswer(q, `wrong${String.fromCharCode(96 + i)}`, i);
    }

    const detail = await getQuestionDetail(q);

    expect(detail?.topRejected).toHaveLength(DETAIL_TOP_REJECTED_LIMIT);
    expect(detail?.topRejected.map((r) => r.count)).toEqual(
      Array.from({ length: DETAIL_TOP_REJECTED_LIMIT }, (_, i) => total - i),
    );
  });

  it("shows a rejected answer the way players typed it, and as stored when no raw form is known", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "Çekiç", 8);
    await createWrongAnswer(q, "z", "Çekiç");
    await addRejectedAnswer(q, "kurek", 3);

    const detail = await getQuestionDetail(q);

    expect(detail?.topRejected).toEqual([
      { normalizedAnswer: "cekic", displayText: "Çekiç", count: 8 },
      { normalizedAnswer: "kurek", displayText: "kurek", count: 3 },
    ]);
  });
});
