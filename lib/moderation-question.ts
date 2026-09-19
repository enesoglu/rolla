/**
 * Everything the moderator needs to judge one question, in one read: the
 * clue, every accepted answer, the telemetry counters, the wrong answers
 * players repeat most, and every report ever filed against it.
 *
 * All queries are scoped to the one question id; nothing here aggregates
 * across questions.
 */
import { asc, desc, eq } from "drizzle-orm";

import {
  acceptedAnswers,
  questionReports,
  questionStats,
  questions,
  rejectedAnswers,
} from "../db/schema";
import { db } from "./db";
import {
  REPORT_STATUSES,
  type AnswerOrigin,
  type QuestionStatus,
  type ReportStatus,
  type ReportType,
} from "./moderation-types";
import { findRawForms } from "./raw-answer-forms";

/** How many of the most repeated wrong answers the screen lists. */
export const DETAIL_TOP_REJECTED_LIMIT = 10;

export type DetailAnswer = {
  id: number;
  answerText: string;
  isCanonical: boolean;
  origin: AnswerOrigin;
};

export type DetailStats = {
  shown: number;
  correct: number;
  wrong: number;
  passed: number;
  instantPass: number;
};

export type DetailRejectedAnswer = {
  normalizedAnswer: string;
  /** What players typed most often for it; the normalized form when unknown. */
  displayText: string;
  count: number;
};

export type DetailReport = {
  reportId: number;
  type: ReportType;
  status: ReportStatus;
  note: string | null;
  userTypedAnswer: string | null;
  weightAtReport: number;
  createdAt: Date;
  resolvedAt: Date | null;
};

export type QuestionDetail = {
  question: {
    id: number;
    letter: string;
    clue: string;
    status: QuestionStatus;
    difficulty: number;
  };
  /** Canonical answers first. */
  answers: DetailAnswer[];
  /** All zeros for a question that has never been shown. */
  stats: DetailStats;
  /** Most repeated first, at most DETAIL_TOP_REJECTED_LIMIT. */
  topRejected: DetailRejectedAnswer[];
  /** Every status, newest first. */
  reports: DetailReport[];
  reportCounts: Record<ReportStatus, number>;
};

const NO_STATS: DetailStats = { shown: 0, correct: 0, wrong: 0, passed: 0, instantPass: 0 };

export function countReportsByStatus(
  reports: { status: ReportStatus }[],
): Record<ReportStatus, number> {
  const counts = Object.fromEntries(REPORT_STATUSES.map((status) => [status, 0])) as Record<
    ReportStatus,
    number
  >;
  for (const { status } of reports) counts[status]++;
  return counts;
}

export async function getQuestionDetail(questionId: number): Promise<QuestionDetail | null> {
  const [question] = await db
    .select({
      id: questions.id,
      letter: questions.letter,
      clue: questions.clue,
      status: questions.status,
      difficulty: questions.difficulty,
    })
    .from(questions)
    .where(eq(questions.id, questionId))
    .limit(1);

  if (!question) return null;

  const [answers, [stats], rejected, reports, rawForms] = await Promise.all([
    db
      .select({
        id: acceptedAnswers.id,
        answerText: acceptedAnswers.answerText,
        isCanonical: acceptedAnswers.isCanonical,
        origin: acceptedAnswers.origin,
      })
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, questionId))
      .orderBy(desc(acceptedAnswers.isCanonical), asc(acceptedAnswers.id)),

    db
      .select({
        shown: questionStats.shown,
        correct: questionStats.correct,
        wrong: questionStats.wrong,
        passed: questionStats.passed,
        instantPass: questionStats.instantPass,
      })
      .from(questionStats)
      .where(eq(questionStats.questionId, questionId))
      .limit(1),

    db
      .select({ normalizedAnswer: rejectedAnswers.normalizedAnswer, count: rejectedAnswers.count })
      .from(rejectedAnswers)
      .where(eq(rejectedAnswers.questionId, questionId))
      .orderBy(desc(rejectedAnswers.count), asc(rejectedAnswers.normalizedAnswer))
      .limit(DETAIL_TOP_REJECTED_LIMIT),

    db
      .select({
        reportId: questionReports.id,
        type: questionReports.type,
        status: questionReports.status,
        note: questionReports.note,
        userTypedAnswer: questionReports.userTypedAnswer,
        weightAtReport: questionReports.weightAtReport,
        createdAt: questionReports.createdAt,
        resolvedAt: questionReports.resolvedAt,
      })
      .from(questionReports)
      .where(eq(questionReports.questionId, questionId))
      .orderBy(desc(questionReports.createdAt), desc(questionReports.id)),

    findRawForms(questionId),
  ]);

  return {
    question,
    answers,
    stats: stats ?? NO_STATS,
    topRejected: rejected.map((r) => ({
      normalizedAnswer: r.normalizedAnswer,
      displayText: rawForms.get(r.normalizedAnswer) ?? r.normalizedAnswer,
      count: r.count,
    })),
    reports,
    reportCounts: countReportsByStatus(reports),
  };
}
