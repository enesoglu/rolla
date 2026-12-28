// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questions, questionReviews, users } from "../db/schema";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createUser,
  createWrongAnswer,
  setQuestionStats,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { TRIAGE_THRESHOLDS, type TriageThresholds } from "./moderation-thresholds";
import { getSuspiciousQuestions, type TriageRow } from "./moderation-triage";
import type { Verdict } from "./review-queue";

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
  brokenVerdicts: 2,
};

/** A verdict row as the review mode leaves it; `live:false` simulates a revert or a revoked member. */
async function verdictOn(
  questionId: number,
  verdict: Verdict,
  live: "live" | "reverted" | "revoked" = "live",
) {
  const userId = await createUser();
  await db.insert(questionReviews).values({
    questionId,
    userId,
    verdict,
    ...(live === "reverted" ? { revertedAt: new Date() } : {}),
  });
  if (live === "revoked") {
    await db.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));
  }
}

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
      hotRejected: { normalizedAnswer: "bahar", displayText: "bahar", count: T.hotRejectedCount },
      shown: 0,
    });
  });

  it("names the most repeated answer when several qualify", async () => {
    const q = await questionWith(null);
    await addRejectedAnswer(q, "kis", 4);
    await addRejectedAnswer(q, "yaz", 9);
    await addRejectedAnswer(q, "sonbahar", 5);

    const [row] = only(await getSuspiciousQuestions(T), [q]);

    expect(row.hotRejected).toEqual({ normalizedAnswer: "yaz", displayText: "yaz", count: 9 });
  });

  it("shows the spelling players typed, not the stored form", async () => {
    const hot = await questionWith(null, "z");
    await addRejectedAnswer(hot, "kasik", T.hotRejectedCount);
    await createWrongAnswer(hot, "z", "kaşık");
    await createWrongAnswer(hot, "z", "kaşık");
    await createWrongAnswer(hot, "z", "kasik");

    const [row] = only(await getSuspiciousQuestions(T), [hot]);

    expect(row.hotRejected?.normalizedAnswer).toBe("kasik");
    expect(row.hotRejected?.displayText).toBe("kaşık");
  });

  it("keeps the stored form when nobody typed the answer", async () => {
    const hot = await questionWith(null, "z");
    await addRejectedAnswer(hot, "kasik", T.hotRejectedCount);
    await createWrongAnswer(hot, "z", "maşa");

    const [row] = only(await getSuspiciousQuestions(T), [hot]);

    expect(row.hotRejected?.displayText).toBe("kasik");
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

describe("getSuspiciousQuestions — broken verdicts from members", () => {
  it("lists a question on verdicts alone: no stats row, no rejected answers", async () => {
    const flagged = await questionWith(null, "z");
    await verdictOn(flagged, "broken");
    await verdictOn(flagged, "broken");

    const rows = only(await getSuspiciousQuestions(T), [flagged]);

    expect(rows.map((r) => r.questionId)).toEqual([flagged]);
    expect(rows[0]).toMatchObject({ reasons: ["broken_verdicts"], brokenVerdicts: 2, shown: 0 });
  });

  it("leaves out a question one verdict short", async () => {
    const short = await questionWith(null, "z");
    await verdictOn(short, "broken");

    expect(only(await getSuspiciousQuestions(T), [short])).toEqual([]);
  });

  it("counts only live verdicts: reverted rows and revoked members do not flag", async () => {
    const q = await questionWith(null, "z");
    await verdictOn(q, "broken");
    await verdictOn(q, "broken", "reverted");
    await verdictOn(q, "broken", "revoked");

    expect(only(await getSuspiciousQuestions(T), [q])).toEqual([]);
  });

  it("never counts a sound or unsure verdict towards the flag", async () => {
    const q = await questionWith(null, "z");
    await verdictOn(q, "sound");
    await verdictOn(q, "unsure");
    await verdictOn(q, "unsure");

    expect(only(await getSuspiciousQuestions(T), [q])).toEqual([]);
  });

  it("below the consensus only: 3 broken + 2 sound listed, 3 broken + 1 sound not", async () => {
    // With production consensus thresholds, 3 broken vs 2 sound is below
    // consensus so it belongs in triage; 3 broken vs 1 sound meets consensus.
    const unsettled = await questionWith(null, "z");
    for (let i = 0; i < 3; i++) await verdictOn(unsettled, "broken");
    for (let i = 0; i < 2; i++) await verdictOn(unsettled, "sound");

    const settled = await questionWith(null, "y");
    for (let i = 0; i < 3; i++) await verdictOn(settled, "broken");
    await verdictOn(settled, "sound");

    const rows = only(await getSuspiciousQuestions(T), [unsettled, settled]);

    expect(rows.map((r) => r.questionId)).toEqual([unsettled]);
    expect(rows[0]).toMatchObject({ reasons: ["broken_verdicts"], brokenVerdicts: 3 });
  });

  it("leaves out a question already pulled from play, however many verdicts it carries", async () => {
    const quarantined = await questionWith(null, "z");
    await verdictOn(quarantined, "broken");
    await verdictOn(quarantined, "broken");
    await verdictOn(quarantined, "broken");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, quarantined));

    expect(only(await getSuspiciousQuestions(T), [quarantined])).toEqual([]);
  });

  it("uses the shared constants by default", async () => {
    const { brokenVerdicts } = TRIAGE_THRESHOLDS;
    const flagged = await questionWith(null, "z");
    for (let i = 0; i < brokenVerdicts; i++) await verdictOn(flagged, "broken");
    const short = await questionWith(null, "y");
    for (let i = 0; i < brokenVerdicts - 1; i++) await verdictOn(short, "broken");

    const rows = only(await getSuspiciousQuestions(), [flagged, short]);

    expect(rows.map((r) => r.questionId)).toEqual([flagged]);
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
