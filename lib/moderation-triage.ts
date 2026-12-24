/**
 * The suspicious-questions list: read-only telemetry triage. It is what makes
 * the panel worth opening even when nobody has filed a report.
 *
 * Questions already pulled from play (`quarantined`, `retired`) are left out:
 * they have been dealt with. The thresholds come from
 * lib/moderation-thresholds.ts and the boundaries are decided by
 * lib/triage-rules.ts; the SQL below only narrows the candidates cheaply, and
 * every row it returns is judged again by the rules.
 */
import { and, desc, eq, gte, inArray, notInArray, or, sql } from "drizzle-orm";

import { questionStats, questions, rejectedAnswers } from "../db/schema";
import { db } from "./db";
import { TRIAGE_THRESHOLDS, type TriageThresholds } from "./moderation-thresholds";
import type { QuestionStatus } from "./moderation-types";
import { findRawFormsByQuestion } from "./raw-answer-forms";
import { liveVerdictTallies } from "./review-queue";
import { compareTriageRows, triageReasons, type TriageReason } from "./triage-rules";
import type { Locale } from "./texts";

export type TriageRow = {
  questionId: number;
  locale: Locale;
  letter: string;
  clue: string;
  difficulty: number;
  status: QuestionStatus;
  shown: number;
  correct: number;
  instantPass: number;
  /**
   * The most repeated rejected answer at or above the threshold; null when there
   * is none. `displayText` is what players typed when any did, the stored form
   * otherwise — the same rule as the question page's rejected answers.
   */
  hotRejected: { normalizedAnswer: string; displayText: string; count: number } | null;
  /** Live `broken` verdicts from members; 0 when there is none. */
  brokenVerdicts: number;
  /** At least one. */
  reasons: TriageReason[];
};

const HANDLED_STATUSES: QuestionStatus[] = ["quarantined", "retired"];

export async function getSuspiciousQuestions(
  thresholds: Readonly<TriageThresholds> = TRIAGE_THRESHOLDS,
): Promise<TriageRow[]> {
  // Rejected answers typed often enough, most repeated first, so the first row
  // seen for a question is its hottest.
  const hotRows = await db
    .select({
      questionId: rejectedAnswers.questionId,
      normalizedAnswer: rejectedAnswers.normalizedAnswer,
      count: rejectedAnswers.count,
    })
    .from(rejectedAnswers)
    .where(gte(rejectedAnswers.count, thresholds.hotRejectedCount))
    .orderBy(desc(rejectedAnswers.count), rejectedAnswers.normalizedAnswer);

  const hottest = new Map<number, { normalizedAnswer: string; count: number }>();
  for (const row of hotRows) {
    if (!hottest.has(row.questionId)) {
      hottest.set(row.questionId, { normalizedAnswer: row.normalizedAnswer, count: row.count });
    }
  }
  const hotQuestionIds = [...hottest.keys()];

  // Live member verdicts over the triage threshold — the only candidate arm
  // that needs no play telemetry at all. Both broken and sound counts come
  // along: the reason below is "below the consensus", and that is a rule,
  // not a count. The raw spellings of the hot answers come along in the same
  // round trip: one query for the whole list, none per row.
  const [verdictTallies, rawForms] = await Promise.all([
    liveVerdictTallies(),
    findRawFormsByQuestion(hotQuestionIds),
  ]);
  const brokenQuestionIds = [...verdictTallies.entries()]
    .filter(([, tally]) => tally.broken >= thresholds.brokenVerdicts)
    .map(([questionId]) => questionId);

  // NULLIF: shown = 0 must never divide, whatever order the conditions run in.
  const correctRate = sql`${questionStats.correct}::float8 / nullif(${questionStats.shown}, 0)`;
  const instantPassRate = sql`${questionStats.instantPass}::float8 / nullif(${questionStats.shown}, 0)`;

  const candidates = await db
    .select({
      questionId: questions.id,
      locale: questions.locale,
      letter: questions.letter,
      clue: questions.clue,
      difficulty: questions.difficulty,
      status: questions.status,
      shown: questionStats.shown,
      correct: questionStats.correct,
      instantPass: questionStats.instantPass,
    })
    .from(questions)
    .leftJoin(questionStats, eq(questionStats.questionId, questions.id))
    .where(
      and(
        notInArray(questions.status, HANDLED_STATUSES),
        or(
          hotQuestionIds.length > 0 ? inArray(questions.id, hotQuestionIds) : undefined,
          brokenQuestionIds.length > 0 ? inArray(questions.id, brokenQuestionIds) : undefined,
          and(
            gte(questionStats.shown, thresholds.minShown),
            or(
              sql`${correctRate} < ${thresholds.lowCorrectRate}::float8`,
              sql`${instantPassRate} >= ${thresholds.highInstantPassRate}::float8`,
            ),
          ),
        ),
      ),
    );

  const rows: TriageRow[] = [];
  for (const candidate of candidates) {
    const shown = candidate.shown ?? 0;
    const correct = candidate.correct ?? 0;
    const instantPass = candidate.instantPass ?? 0;
    const hot = hottest.get(candidate.questionId) ?? null;
    const hotRejected = hot
      ? {
          ...hot,
          displayText:
            rawForms.get(candidate.questionId)?.get(hot.normalizedAnswer) ?? hot.normalizedAnswer,
        }
      : null;

    const reasons = triageReasons(
      {
        shown,
        correct,
        instantPass,
        topRejectedCount: hotRejected?.count ?? null,
        brokenVerdicts: verdictTallies.get(candidate.questionId)?.broken ?? 0,
        soundVerdicts: verdictTallies.get(candidate.questionId)?.sound ?? 0,
      },
      thresholds,
    );
    if (reasons.length === 0) continue;

    rows.push({
      questionId: candidate.questionId,
      locale: candidate.locale,
      letter: candidate.letter,
      clue: candidate.clue,
      difficulty: candidate.difficulty,
      status: candidate.status,
      shown,
      correct,
      instantPass,
      hotRejected,
      brokenVerdicts: verdictTallies.get(candidate.questionId)?.broken ?? 0,
      reasons,
    });
  }

  return rows.sort(compareTriageRows);
}
