// Touches the DB: refuses to run against a non-local target or with
// NODE_ENV=production. Must come BEFORE the first import that reaches the DB
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questionReviews, questions } from "../db/schema";
import { db } from "../lib/db";
import { cleanupFixtures, createQuestion, createUser, warmPool } from "./support/db-fixtures";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/**
 * Letter scopes, indexes, and question_reviews are tested against the real
 * database: CHECK constraints live in SQL, not in schema object metadata.
 * (Migrations must be applied to the local test database.)
 */

/**
 * Drizzle may wrap the driver error; the CHECK/unique name sits somewhere in
 * the cause chain. If no error is thrown, fail loudly so it is not mistaken for success.
 */
async function failureMessages(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const messages: string[] = [];
    for (let cause: unknown = error; cause; cause = (cause as { cause?: unknown }).cause) {
      messages.push(String((cause as { message?: unknown }).message ?? cause));
    }
    return messages.join("\n");
  }
  throw new Error("expected rejection did not occur");
}

const insertQuestion = (letter: string, locale: "tr" | "en") =>
  db.insert(questions).values({ letter, locale, clue: "scope test" });

describe("questions letter scope — locale CHECK", () => {
  it("'w' cannot enter the Turkish pool", async () => {
    const messages = await failureMessages(insertQuestion("w", "tr"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'ç' cannot enter the English pool", async () => {
    const messages = await failureMessages(insertQuestion("ç", "en"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'x' cannot enter the English pool", async () => {
    const messages = await failureMessages(insertQuestion("x", "en"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'w' enters the English pool", async () => {
    const id = await createQuestion("w", { locale: "en" });

    const [row] = await db.select().from(questions).where(eq(questions.id, id));
    expect(row.letter).toBe("w");
    expect(row.locale).toBe("en");
  });

  it("Turkish default unchanged: omitting locale defaults to 'tr'", async () => {
    const id = await createQuestion("z");

    const [row] = await db.select().from(questions).where(eq(questions.id, id));
    expect(row.locale).toBe("tr");
  });
});

describe("questions_letter_status_idx", () => {
  it("leads with locale: game setup scans only one language pool", async () => {
    const result = await db.execute(
      sql`select indexdef from pg_indexes
          where tablename = 'questions' and indexname = 'questions_letter_status_idx'`,
    );
    const [row] = result.rows as { indexdef: string }[];
    expect(row.indexdef).toMatch(/USING btree \(locale, letter, status\)/);
  });
});

describe("question_reviews", () => {
  it("a member judges a question once — a second row hits the unique index", async () => {
    const questionId = await createQuestion();
    const userId = await createUser();
    await db.insert(questionReviews).values({ questionId, userId, verdict: "sound" });

    const messages = await failureMessages(
      db.insert(questionReviews).values({ questionId, userId, verdict: "unsure" }),
    );

    expect(messages).toMatch(/question_reviews_uniq/);
  });

  it("deleting a question cascades to its reviews", async () => {
    const questionId = await createQuestion();
    const userId = await createUser();
    await db.insert(questionReviews).values({ questionId, userId, verdict: "broken" });

    await db.delete(questions).where(eq(questions.id, questionId));

    const rows = await db
      .select()
      .from(questionReviews)
      .where(eq(questionReviews.questionId, questionId));
    expect(rows).toHaveLength(0);
  });

  it("member and live question indexes are created by migrations", async () => {
    const result = await db.execute(
      sql`select indexname, indexdef from pg_indexes where tablename = 'question_reviews'`,
    );
    const defs = Object.fromEntries(
      (result.rows as { indexname: string; indexdef: string }[]).map((r) => [r.indexname, r.indexdef]),
    );

    // "All reviews by this member" — including reverted ones, newest first.
    expect(defs["question_reviews_by_user_idx"]).toMatch(/btree \(user_id, created_at\)/);
    // "Live reviews for this question" — partial index, excludes reverted rows.
    expect(defs["question_reviews_live_idx"]).toMatch(/btree \(question_id\)/);
    expect(defs["question_reviews_live_idx"]).toMatch(/reverted_at IS NULL/);
    expect(defs["question_reviews_uniq"]).toMatch(/UNIQUE INDEX question_reviews_uniq/);
    expect(defs["question_reviews_uniq"]).toMatch(/btree \(question_id, user_id\)/);
  });
});
