/**
 * Resets gameplay telemetry, sessions, reports, reviews, and user trust stats
 * while preserving user accounts, roles, questions, and seed answers.
 * Runs inside a caller-supplied transaction (`PilotResetTx`).
 */
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import type { DbExecutor } from "../lib/db-executor";
import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionReports,
  questionRevisions,
  questionReviews,
  questionStats,
  questions,
  rejectedAnswers,
  users,
} from "./schema";

export type PilotResetTx = DbExecutor & { rollback(): never };

export type PilotResetDeletes = {
  questionReviews: number;
  questionReports: number;
  questionRevisions: number;
  gameAnswers: number;
  gameSessions: number;
  rejectedAnswers: number;
  questionStats: number;
  /** Only rows with origin 'moderator' or 'consensus'. */
  acceptedAnswers: number;
};

export type QuestionForManualDecision = {
  id: number;
  letter: string;
  clue: string;
};

export type LiveEditedQuestion = QuestionForManualDecision & {
  edits: {
    type: "clue_edited" | "difficulty_changed";
    before: unknown;
    after: unknown;
  }[];
};

export type PilotResetSummary = {
  database: string;
  deletes: PilotResetDeletes;
  usersReset: number;
  questionsActivated: number;
  manual: {
    retired: QuestionForManualDecision[];
    draft: QuestionForManualDecision[];
    liveEdited: LiveEditedQuestion[];
  };
};

async function listQuestions(
  tx: DbExecutor,
  status: "retired" | "draft",
): Promise<QuestionForManualDecision[]> {
  return tx
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(eq(questions.status, status))
    .orderBy(questions.id);
}

export async function resetPilotState(tx: PilotResetTx): Promise<PilotResetSummary> {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(
    sql`lock table questions, question_reports, question_revisions,
        game_answers, game_sessions, question_stats, rejected_answers,
        accepted_answers, users, question_reviews in share row exclusive mode`,
  );

  const nameResult = await tx.execute(sql`select current_database() as database`);
  const database = (nameResult.rows[0] as { database: string }).database;

  const retired = await listQuestions(tx, "retired");
  const draft = await listQuestions(tx, "draft");

  const editRows = await tx
    .select({
      id: questions.id,
      letter: questions.letter,
      clue: questions.clue,
      type: questionRevisions.type,
      before: questionRevisions.before,
      after: questionRevisions.after,
    })
    .from(questionRevisions)
    .innerJoin(questions, eq(questionRevisions.questionId, questions.id))
    .where(
      and(
        isNull(questionRevisions.revertedAt),
        inArray(questionRevisions.type, ["clue_edited", "difficulty_changed"]),
      ),
    )
    .orderBy(questions.id, questionRevisions.id);

  const liveEdited: LiveEditedQuestion[] = [];
  for (const row of editRows) {
    const edit = {
      type: row.type as "clue_edited" | "difficulty_changed",
      before: row.before,
      after: row.after,
    };
    const previous = liveEdited[liveEdited.length - 1];
    if (previous && previous.id === row.id) previous.edits.push(edit);
    else liveEdited.push({ id: row.id, letter: row.letter, clue: row.clue, edits: [edit] });
  }

  // Delete questionReports before gameSessions because session_id does not cascade.
  const deletes: PilotResetDeletes = {
    questionReviews: (await tx.delete(questionReviews).returning({ id: questionReviews.id })).length,
    questionReports: (await tx.delete(questionReports).returning({ id: questionReports.id })).length,
    questionRevisions: (
      await tx.delete(questionRevisions).returning({ id: questionRevisions.id })
    ).length,
    gameAnswers: (await tx.delete(gameAnswers).returning({ id: gameAnswers.id })).length,
    gameSessions: (await tx.delete(gameSessions).returning({ id: gameSessions.id })).length,
    questionStats: (
      await tx.delete(questionStats).returning({ questionId: questionStats.questionId })
    ).length,
    rejectedAnswers: (
      await tx.delete(rejectedAnswers).returning({ questionId: rejectedAnswers.questionId })
    ).length,
    acceptedAnswers: (
      await tx
        .delete(acceptedAnswers)
        .where(inArray(acceptedAnswers.origin, ["moderator", "consensus"]))
        .returning({ id: acceptedAnswers.id })
    ).length,
  };

  const usersReset = (
    await tx
      .update(users)
      .set({
        trustScore: 0.5,
        reportsResolved: 0,
        reportsAccurate: 0,
        goldSeen: 0,
        goldCorrect: 0,
        contributionsRevokedAt: null,
      })
      .where(
        or(
          ne(users.trustScore, 0.5),
          ne(users.reportsResolved, 0),
          ne(users.reportsAccurate, 0),
          ne(users.goldSeen, 0),
          ne(users.goldCorrect, 0),
          isNotNull(users.contributionsRevokedAt),
        ),
      )
      .returning({ id: users.id })
  ).length;

  const questionsActivated = (
    await tx
      .update(questions)
      .set({ status: "active" })
      .where(eq(questions.status, "quarantined"))
      .returning({ id: questions.id })
  ).length;

  return { database, deletes, usersReset, questionsActivated, manual: { retired, draft, liveEdited } };
}
