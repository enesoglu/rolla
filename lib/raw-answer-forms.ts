/**
 * Readable spellings for normalized answers.
 *
 * `rejected_answers` keeps only the normalized form ("cekic"), which is what
 * matching needs but not what a person should read. What players actually typed
 * ("Çekiç") is still in `game_answers.submitted_answer`. Normalization stays in
 * db/normalize.ts: the raw answers are normalized with it here, never with a
 * second implementation.
 */
import { and, count, eq, inArray, isNotNull } from "drizzle-orm";

import { normalizeAnswer } from "../db/normalize";
import { gameAnswers } from "../db/schema";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";

export type RawAnswerCount = { answer: string; count: number };

/**
 * For each normalized answer, the spelling players typed most often. Ties go
 * to the spelling that sorts first, so the choice never depends on row order.
 * Answers that normalize to nothing are skipped.
 */
export function pickRawForms(rawAnswers: RawAnswerCount[]): Map<string, string> {
  const best = new Map<string, RawAnswerCount>();

  for (const candidate of rawAnswers) {
    const normalized = normalizeAnswer(candidate.answer);
    if (!normalized) continue;

    const current = best.get(normalized);
    const wins =
      !current ||
      candidate.count > current.count ||
      (candidate.count === current.count && candidate.answer < current.answer);
    if (wins) best.set(normalized, candidate);
  }

  return new Map([...best].map(([normalized, { answer }]) => [normalized, answer]));
}

/**
 * `findRawForms` for a whole list of questions: one query for all of them, so
 * a list page pays one round trip instead of one per row. Questions without a
 * wrong answer simply have no entry.
 */
export async function findRawFormsByQuestion(
  questionIds: readonly number[],
  executor: DbExecutor = db,
): Promise<Map<number, Map<string, string>>> {
  const result = new Map<number, Map<string, string>>();
  if (questionIds.length === 0) return result;

  const rows = await executor
    .select({
      questionId: gameAnswers.questionId,
      answer: gameAnswers.submittedAnswer,
      count: count(),
    })
    .from(gameAnswers)
    .where(
      and(
        inArray(gameAnswers.questionId, [...questionIds]),
        eq(gameAnswers.outcome, "wrong"),
        isNotNull(gameAnswers.submittedAnswer),
      ),
    )
    .groupBy(gameAnswers.questionId, gameAnswers.submittedAnswer);

  const byQuestion = new Map<number, RawAnswerCount[]>();
  for (const row of rows) {
    if (row.answer === null) continue;
    const list = byQuestion.get(row.questionId) ?? [];
    list.push({ answer: row.answer, count: row.count });
    byQuestion.set(row.questionId, list);
  }
  for (const [questionId, rawAnswers] of byQuestion) {
    result.set(questionId, pickRawForms(rawAnswers));
  }
  return result;
}

/**
 * The most typed spelling of each wrong answer given to a question. Only
 * `wrong` outcomes: that is where `rejected_answers` entries come from.
 */
export async function findRawForms(
  questionId: number,
  executor: DbExecutor = db,
): Promise<Map<string, string>> {
  return (await findRawFormsByQuestion([questionId], executor)).get(questionId) ?? new Map();
}
