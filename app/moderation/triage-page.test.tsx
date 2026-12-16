// The real page against the real database, with only the session mocked: refuses to run against a
// non-local target or with NODE_ENV=production. Must come before the first import that reaches the
// database (see tests/db-test-guard.test.ts).
import "../../tests/support/require-local-database";
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import { auth } from "../../auth";
import { questions } from "../../db/schema";
import { db } from "../../lib/db";
import { TRIAGE_THRESHOLDS } from "../../lib/moderation-thresholds";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  setQuestionStats,
  warmPool,
} from "../../tests/support/db-fixtures";
import { findAll, textOf } from "../../tests/support/element-tree";
import ModerationPage from "./page";

/**
 * "The question under the threshold is not on the list, the one over it is" —
 * end to end: what a moderator reads on /moderation, with the production
 * thresholds. Every boundary below is derived from lib/moderation-thresholds.ts
 * (with the same float division the rules use), so retuning a threshold does
 * not break these tests, only a wrong boundary does.
 */

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const { minShown, lowCorrectRate, highInstantPassRate, hotRejectedCount } = TRIAGE_THRESHOLDS;

beforeAll(warmPool);
beforeEach(() => authMock.mockResolvedValue({ user: { id: "u1", role: "moderator" } }));
afterEach(async () => {
  authMock.mockReset();
  await cleanupFixtures();
});

/** A fixture question with a clue no other question has, so it can be found in the page text. */
async function question(
  stats: Parameters<typeof setQuestionStats>[1] | null,
  letter = "z",
): Promise<{ id: number; clue: string }> {
  const id = await createQuestion(letter);
  const clue = `triage-page-test-${randomUUID()}`;
  await db.update(questions).set({ clue }).where(eq(questions.id, id));
  if (stats) await setQuestionStats(id, stats);
  return { id, clue };
}

/** The text of the suspicious-questions section as the moderator sees it. */
async function suspiciousText(): Promise<string> {
  const page = await ModerationPage({ searchParams: Promise.resolve({}) });
  const [section] = findAll(page, (el) => el.props["aria-labelledby"] === "triage-heading", {
    expand: true,
  });
  return textOf(section);
}

/** The largest number of correct answers that still counts as a low rate for `shown`. */
const highestLowCorrect = (shown: number) => {
  let correct = 0;
  while ((correct + 1) / shown < lowCorrectRate) correct++;
  return correct;
};

/** The smallest number of instant passes that counts as a high rate for `shown`. */
const lowestHighInstantPass = (shown: number) => {
  let count = 0;
  while (count / shown < highInstantPassRate) count++;
  return count;
};

describe("/moderation — suspicious questions, at the production thresholds", () => {
  it("lists a question below the correct-rate threshold and not one at it", async () => {
    const shown = Math.max(minShown, 20);
    const low = highestLowCorrect(shown);
    const suspicious = await question({ shown, correct: low }, "z");
    const fine = await question({ shown, correct: low + 1 }, "y");

    const text = await suspiciousText();

    expect(text).toContain(suspicious.clue);
    expect(text).not.toContain(fine.clue);
  });

  it("lists a question shown exactly the minimum number of times, and not one shown once less", async () => {
    const listed = await question({ shown: minShown, correct: 0 }, "z");
    const notListed = await question({ shown: minShown - 1, correct: 0 }, "y");

    const text = await suspiciousText();

    expect(text).toContain(listed.clue);
    expect(text).not.toContain(notListed.clue);
  });

  it("lists a question at the instant-pass threshold and not one below it", async () => {
    const shown = Math.max(minShown, 20);
    const atThreshold = lowestHighInstantPass(shown);
    // Every showing answered right, so the correct rate cannot be what lists it.
    const listed = await question({ shown, correct: shown, instantPass: atThreshold }, "z");
    const notListed = await question({ shown, correct: shown, instantPass: atThreshold - 1 }, "y");

    const text = await suspiciousText();

    expect(text).toContain(listed.clue);
    expect(text).not.toContain(notListed.clue);
  });

  it("lists a question with an answer rejected as often as the threshold and not one rejected once less", async () => {
    const hot = await question(null, "z");
    const cold = await question(null, "y");
    await addRejectedAnswer(hot.id, "bahar", hotRejectedCount);
    await addRejectedAnswer(cold.id, "bahar", hotRejectedCount - 1);

    const text = await suspiciousText();

    expect(text).toContain(hot.clue);
    expect(text).not.toContain(cold.clue);
  });

  it("leaves out a question that was never shown and has nothing rejected", async () => {
    const untouched = await question(null);
    const zero = await question({ shown: 0 }, "y");

    const text = await suspiciousText();

    expect(text).not.toContain(untouched.clue);
    expect(text).not.toContain(zero.clue);
  });

  it("stops listing a question once it has been pulled from play", async () => {
    const suspicious = await question({ shown: minShown, correct: 0 });
    expect(await suspiciousText()).toContain(suspicious.clue);

    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, suspicious.id));

    expect(await suspiciousText()).not.toContain(suspicious.clue);
  });

  it("quotes how often a listed question was shown, so a small sample can be weighed", async () => {
    const listed = await question({ shown: minShown + 3, correct: 0 });

    const text = await suspiciousText();

    expect(text).toContain(listed.clue);
    expect(text).toContain(`${minShown + 3} oyunda 0 doğru`);
  });
});
