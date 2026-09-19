/**
 * The moderator's queue: pending reports, grouped by question, newest first.
 * Only `pending` reports are read; anything a moderator has resolved drops out.
 */
import { eq, inArray } from "drizzle-orm";

import { acceptedAnswers, questionReports, questions } from "../db/schema";
import { db } from "./db";
import { groupQueue, type QueueGroup } from "./queue-grouping";

export async function getPendingQueue(): Promise<QueueGroup[]> {
  const rows = await db
    .select({
      reportId: questionReports.id,
      questionId: questionReports.questionId,
      letter: questions.letter,
      clue: questions.clue,
      type: questionReports.type,
      note: questionReports.note,
      userTypedAnswer: questionReports.userTypedAnswer,
      weightAtReport: questionReports.weightAtReport,
      createdAt: questionReports.createdAt,
    })
    .from(questionReports)
    .innerJoin(questions, eq(questionReports.questionId, questions.id))
    .where(eq(questionReports.status, "pending"));

  if (rows.length === 0) return [];

  const answers = await db
    .select({
      questionId: acceptedAnswers.questionId,
      answerText: acceptedAnswers.answerText,
      isCanonical: acceptedAnswers.isCanonical,
    })
    .from(acceptedAnswers)
    .where(inArray(acceptedAnswers.questionId, [...new Set(rows.map((r) => r.questionId))]));

  return groupQueue(rows, answers);
}
