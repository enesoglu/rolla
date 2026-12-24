/**
 * Everything the moderator needs to judge one question, in one read: the
 * clue, every accepted answer, the telemetry counters, the wrong answers
 * players repeat most, every report ever filed against it and its change
 * ledger.
 *
 * All queries are scoped to the one question id; nothing here aggregates
 * across questions.
 */
import { asc, desc, eq } from "drizzle-orm";

import {
  acceptedAnswers,
  questionReports,
  questionRevisions,
  questionStats,
  questions,
  rejectedAnswers,
  users,
} from "../db/schema";
import { db } from "./db";
import {
  REPORT_STATUSES,
  type AnswerOrigin,
  type QuestionStatus,
  type ReportStatus,
  type ReportType,
  type RevisionType,
} from "./moderation-types";
import { findRawForms } from "./raw-answer-forms";
import type { Locale } from "./texts";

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

export type DetailRevision = {
  id: number;
  type: RevisionType;
  before: unknown;
  after: unknown;
  reason: string | null;
  /** The reports that triggered it. */
  sourceReportIds: number[];
  /** Who applied it; null when it was applied automatically. */
  appliedBy: string | null;
  createdAt: Date;
  revertedAt: Date | null;
};

export type QuestionDetail = {
  question: {
    id: number;
    locale: Locale;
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
  /** The change ledger of this question, newest first. */
  revisions: DetailRevision[];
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
      locale: questions.locale,
      letter: questions.letter,
      clue: questions.clue,
      status: questions.status,
      difficulty: questions.difficulty,
    })
    .from(questions)
    .where(eq(questions.id, questionId))
    .limit(1);

  if (!question) return null;

  const [answers, [stats], rejected, reports, revisions, rawForms] = await Promise.all([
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

    db
      .select({
        id: questionRevisions.id,
        type: questionRevisions.type,
        before: questionRevisions.before,
        after: questionRevisions.after,
        reason: questionRevisions.reason,
        sourceReportIds: questionRevisions.sourceReportIds,
        appliedByName: users.name,
        appliedByEmail: users.email,
        appliedByUserId: questionRevisions.appliedByUserId,
        createdAt: questionRevisions.createdAt,
        revertedAt: questionRevisions.revertedAt,
      })
      .from(questionRevisions)
      .leftJoin(users, eq(users.id, questionRevisions.appliedByUserId))
      .where(eq(questionRevisions.questionId, questionId))
      .orderBy(desc(questionRevisions.createdAt), desc(questionRevisions.id)),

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
    revisions: revisions.map(({ appliedByName, appliedByEmail, appliedByUserId, ...revision }) => ({
      ...revision,
      appliedBy: appliedByUserId === null ? null : (appliedByName ?? appliedByEmail ?? appliedByUserId),
    })),
  };
}
