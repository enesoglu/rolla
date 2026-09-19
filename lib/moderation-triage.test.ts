// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questions } from "../db/schema";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  setQuestionStats,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { TRIAGE_THRESHOLDS, type TriageThresholds } from "./moderation-thresholds";
import { getSuspiciousQuestions, type TriageRow } from "./moderation-triage";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/** The dev database holds real questions too; look at the fixture questions only. */
const only = (rows: TriageRow[], questionIds: number[]) =>
  rows.filter((row) => questionIds.includes(row.questionId));

/** Round numbers of their own, so a boundary is exact whatever the production thresholds are. */
const T: TriageThresholds = {
  minShown: 10,
  lowCorrectRate: 0.5,
  highInstantPassRate: 0.4,
  hotRejectedCount: 3,
};

async function questionWith(
  stats: Parameters<typeof setQuestionStats>[1] | null,
  letter = "z",
): Promise<number> {
  const id = await createQuestion(letter);
  if (stats) await setQuestionStats(id, stats);
  return id;
}

describe("getSuspiciousQuestions — low correct rate", () => {
  it("lists a question below the threshold and leaves out one above it", async () => {
    const below = await questionWith({ shown: 10, correct: 4 }, "z");
    const at = await questionWith({ shown: 10, correct: 5 }, "y");
    const above = await questionWith({ shown: 10, correct: 9 }, "v");

    const rows = only(await getSuspiciousQuestions(T), [below, at, above]);

    expect(rows.map((r) => r.questionId)).toEqual([below]);
    expect(rows[0].reasons).toEqual(["low_correct_rate"]);
  });

  it("leaves out a question shown fewer times than the minimum, however bad, and lists one shown exactly the minimum", async () => {
    const tooFew = await questionWith({ shown: 9, correct: 0 }, "z");
    const enough = await questionWith({ shown: 10, correct: 0 }, "y");

    const rows = only(await getSuspiciousQuestions(T), [tooFew, enough]);

    expect(rows.map((r) => r.questionId)).toEqual([enough]);
  });

  it("leaves out a question that has never been shown, and one with no stats row at all", async () => {
    const zero = await questionWith({ shown: 0 }, "z");
    const noRow = await questionWith(null, "y");

    expect(only(await getSuspiciousQuestions(T), [zero, noRow])).toEqual([]);
    expect(only(await getSuspiciousQuestions({ ...T, minShown: 0 }), [zero, noRow])).toEqual([]);
  });

  it("uses the shared constants by default", async () => {
    const { minShown } = TRIAGE_THRESHOLDS;
    const listed = await questionWith({ shown: minShown, correct: 0 }, "z");
    const notListed = await questionWith({ shown: minShown - 1, correct: 0 }, "y");

    const rows = only(await getSuspiciousQuestions(), [listed, notListed]);

    expect(rows.map((r) => r.questionId)).toEqual([listed]);
  });
});

describe("getSuspiciousQuestions — high instant pass", () => {
  it("lists a rate at the threshold and leaves out one below it", async () => {
    const at = await questionWith({ shown: 10, correct: 10, instantPass: 4 }, "z");
    const below = await questionWith({ shown: 10, correct: 10, instantPass: 3 }, "y");

    const rows = only(await getSuspiciousQuestions(T), [at, below]);

    expect(rows.map((r) => r.questionId)).toEqual([at]);
    expect(rows[0].reasons).toEqual(["high_instant_pass"]);
  });

  it("leaves out a question shown fewer times than the minimum", async () => {
    const q = await questionWith({ shown: 9, correct: 9, instantPass: 9 });

    expect(only(await getSuspiciousQuestions(T), [q])).toEqual([]);
  });
});

describe("getSuspiciousQuestions — hot rejected answer", () => {
  it("lists a question with an answer rejected at least the threshold number of times and leaves out one below it", async () => {
    const hot = await questionWith(null, "z");
    const cold = await questionWith(null, "y");
    await addRejectedAnswer(hot, "bahar", T.hotRejectedCount);
    await addRejectedAnswer(cold, "bahar", T.hotRejectedCount - 1);

    const rows = only(await getSuspiciousQuestions(T), [hot, cold]);

    expect(rows.map((r) => r.questionId)).toEqual([hot]);
    expect(rows[0]).toMatchObject({
      reasons: ["hot_rejected_answer"],
      hotRejected: { normalizedAnswer: "bahar", count: T.hotRejectedCount },
      shown: 0,
    });
  });

  it("names the most repeated answer when several qualify", async () => {
    const q = await questionWith(null);
    await addRejectedAnswer(q, "kis", 4);
    await addRejectedAnswer(q, "yaz", 9);
    await addRejectedAnswer(q, "sonbahar", 5);

    const [row] = only(await getSuspiciousQuestions(T), [q]);

    expect(row.hotRejected).toEqual({ normalizedAnswer: "yaz", count: 9 });
  });

  it("uses the shared constants by default", async () => {
    const { hotRejectedCount } = TRIAGE_THRESHOLDS;
    const hot = await questionWith(null, "z");
    const cold = await questionWith(null, "y");
    await addRejectedAnswer(hot, "bahar", hotRejectedCount);
    await addRejectedAnswer(cold, "bahar", hotRejectedCount - 1);

    expect(only(await getSuspiciousQuestions(), [hot, cold]).map((r) => r.questionId)).toEqual([hot]);
  });
});

describe("getSuspiciousQuestions — rows", () => {
  it("lists a question once, with every reason it meets, and its numbers", async () => {
    const q = await questionWith({ shown: 20, correct: 2, instantPass: 12 });
    await addRejectedAnswer(q, "bahar", 8);
    await db.update(questions).set({ difficulty: 3 }).where(eq(questions.id, q));

    const rows = only(await getSuspiciousQuestions(T), [q]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      questionId: q,
      letter: "z",
      clue: "test ipucu",
      difficulty: 3,
      shown: 20,
      correct: 2,
      instantPass: 12,
      reasons: ["low_correct_rate", "high_instant_pass", "hot_rejected_answer"],
    });
  });

  it("leaves out questions already pulled from play, however suspicious", async () => {
    const quarantined = await questionWith({ shown: 20, correct: 0 }, "z");
    const retired = await questionWith({ shown: 20, correct: 0 }, "y");
    const open = await questionWith({ shown: 20, correct: 0 }, "v");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, quarantined));
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, retired));

    const rows = only(await getSuspiciousQuestions(T), [quarantined, retired, open]);

    expect(rows.map((r) => r.questionId)).toEqual([open]);
  });

  it("puts the most shown first, then the Turkish alphabet order", async () => {
    const fewer = await questionWith({ shown: 12, correct: 0 }, "a");
    const many = await questionWith({ shown: 30, correct: 0 }, "z");
    const tiedD = await questionWith({ shown: 20, correct: 0 }, "d");
    const tiedC = await questionWith({ shown: 20, correct: 0 }, "ç");

    const rows = only(await getSuspiciousQuestions(T), [fewer, many, tiedD, tiedC]);

    expect(rows.map((r) => r.questionId)).toEqual([many, tiedC, tiedD, fewer]);
  });
});
