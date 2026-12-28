/**
 * Pure shaping of the pending-report queue: one group per question, the group
 * with the newest report first. Kept apart from the query (lib/moderation-queue.ts)
 * so the ordering rules can be tested without a database.
 *
 * Ordering is done here, in JS, and never left to SQL: letters have to follow
 * the Turkish alphabet (lib/alphabet.ts), which neither a default string sort
 * nor a SQL `ORDER BY letter` guarantees.
 */
import { compareByAlphabet } from "./alphabet";
import type { ReportType } from "./moderation-types";
import type { Locale } from "./texts";

export type QueueReport = {
  reportId: number;
  type: ReportType;
  note: string | null;
  userTypedAnswer: string | null;
  weightAtReport: number;
  createdAt: Date;
};

export type QueueRow = QueueReport & {
  questionId: number;
  locale: Locale;
  letter: string;
  clue: string;
};

export type QueueGroup = {
  questionId: number;
  locale: Locale;
  letter: string;
  clue: string;
  /** The canonical answer, or the first accepted one when none is flagged. */
  canonicalAnswer: string | null;
  /** Newest first. */
  reports: QueueReport[];
};

export type AcceptedAnswerRow = {
  questionId: number;
  answerText: string;
  isCanonical: boolean;
};

/** Newest first; the id breaks ties so the order is stable. */
function newestFirst(a: QueueReport, b: QueueReport): number {
  return b.createdAt.getTime() - a.createdAt.getTime() || b.reportId - a.reportId;
}

function canonicalAnswerOf(answers: AcceptedAnswerRow[]): string | null {
  const canonical = answers.find((a) => a.isCanonical) ?? answers[0];
  return canonical?.answerText ?? null;
}

export function groupQueue(rows: QueueRow[], answers: AcceptedAnswerRow[]): QueueGroup[] {
  const answersByQuestion = new Map<number, AcceptedAnswerRow[]>();
  for (const answer of answers) {
    const list = answersByQuestion.get(answer.questionId) ?? [];
    list.push(answer);
    answersByQuestion.set(answer.questionId, list);
  }

  const groups = new Map<number, QueueGroup>();
  for (const { questionId, locale, letter, clue, ...report } of rows) {
    let group = groups.get(questionId);
    if (!group) {
      group = {
        questionId,
        locale,
        letter,
        clue,
        canonicalAnswer: canonicalAnswerOf(answersByQuestion.get(questionId) ?? []),
        reports: [],
      };
      groups.set(questionId, group);
    }
    group.reports.push(report);
  }

  for (const group of groups.values()) group.reports.sort(newestFirst);

  // Each group's first report is its newest. Groups whose newest reports have
  // the same timestamp fall back to alphabet order, then to the question id.
  return [...groups.values()].sort(
    (a, b) =>
      b.reports[0].createdAt.getTime() - a.reports[0].createdAt.getTime() ||
      compareByAlphabet(a.letter, b.letter) ||
      a.questionId - b.questionId,
  );
}
