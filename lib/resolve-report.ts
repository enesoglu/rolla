/**
 * Resolving a report. Every resolution starts by CLAIMING the report: a single
 * conditional UPDATE that moves it out of `pending` and returns the row only if
 * this call is the one that moved it. Nothing else — no counter, no revision, no
 * change to the question — is written unless the claim returned a row.
 *
 * The decision is never made by reading first and writing after: two requests
 * (a double click, two moderators) would both read `pending` and both write.
 * The `WHERE status = 'pending'` in the UPDATE is what decides. The second
 * request waits for the first one's row lock, re-checks the condition and
 * matches nothing. Same principle as lib/record-answer.ts.
 *
 * The claim also records when and by whom: `resolved_at` is the database's
 * `now()`, like every other timestamp the game writes, so it never depends on
 * the app server's clock.
 */
import { and, eq, sql } from "drizzle-orm";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  questionReports,
  questionRevisions,
  questions,
  rejectedAnswers,
  users,
} from "../db/schema";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";
import type { QuestionStatus, ReportType } from "./moderation-types";
import { findRawForms } from "./raw-answer-forms";
import { PULL_VINDICATES } from "./report-credit";

/** The status a resolution moves a report to. */
export type ResolutionStatus = "applied" | "rejected";

export type ClaimedReport = {
  id: number;
  questionId: number;
  /** The reporter. */
  userId: string;
  type: ReportType;
  userTypedAnswer: string | null;
};

/**
 * Moves one report from `pending` to `status` and stamps who resolved it and
 * when. Returns the report when this call did it, null when it did not (already
 * resolved, or no such report) — and then leaves the row exactly as it was.
 */
export async function claimReport(
  executor: DbExecutor,
  reportId: number,
  status: ResolutionStatus,
  resolverId: string,
): Promise<ClaimedReport | null> {
  const [claimed] = await executor
    .update(questionReports)
    .set({ status, resolvedAt: sql`now()`, resolvedByUserId: resolverId })
    .where(and(eq(questionReports.id, reportId), eq(questionReports.status, "pending")))
    .returning({
      id: questionReports.id,
      questionId: questionReports.questionId,
      userId: questionReports.userId,
      type: questionReports.type,
      userTypedAnswer: questionReports.userTypedAnswer,
    });

  return claimed ?? null;
}

/**
 * Thrown inside a resolution's transaction to abandon everything written so
 * far and answer with `result` instead. Used when the claim has already
 * happened but the action turns out to be a no-op or invalid: the report has to
 * go back to pending, as if nothing had been tried.
 */
class Rollback<T> extends Error {
  constructor(readonly result: T) {
    super("rollback");
  }
}

async function transaction<T>(work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  try {
    return await db.transaction((tx) => work(tx));
  } catch (error) {
    if (error instanceof Rollback) return error.result as T;
    throw error;
  }
}

/**
 * Claims every report of a question that is still pending, in one statement,
 * with the same stamp as `claimReport`. Returns exactly the ones this call
 * moved.
 */
async function claimPendingReportsOfQuestion(
  executor: DbExecutor,
  questionId: number,
  status: ResolutionStatus,
  resolverId: string,
): Promise<{ id: number; userId: string; type: ReportType }[]> {
  return executor
    .update(questionReports)
    .set({ status, resolvedAt: sql`now()`, resolvedByUserId: resolverId })
    .where(and(eq(questionReports.questionId, questionId), eq(questionReports.status, "pending")))
    .returning({
      id: questionReports.id,
      userId: questionReports.userId,
      type: questionReports.type,
    });
}

/** Why a claim matched nothing. */
export async function explainMissedClaim(
  executor: DbExecutor,
  reportId: number,
): Promise<{ status: "already_resolved" } | { status: "not_found" }> {
  const [report] = await executor
    .select({ id: questionReports.id })
    .from(questionReports)
    .where(eq(questionReports.id, reportId))
    .limit(1);

  return report ? { status: "already_resolved" } : { status: "not_found" };
}

/**
 * Credits the reporters of reports that were just resolved: `reports_resolved`
 * goes up for each report, and `reports_accurate` too for the ones the outcome
 * bore out (`accurate`; see lib/report-credit.ts for what that means). The trust
 * score itself is not touched: the pilot does not use it, but these counters
 * must accumulate from day one, because they cannot be reconstructed afterwards.
 *
 * Call it only after a claim returned the report(s): that is what makes a
 * double click count once. The counters move by SQL increments, never by
 * read-then-write, so simultaneous resolutions cannot lose an update.
 *
 * `credits` has one entry per resolved report, each saying whether THAT report
 * was borne out. It takes them all in one call, and updates the reporters in one
 * fixed order: two transactions that credit overlapping reporters then take the
 * row locks in the same order and cannot deadlock. (Two calls, one for the
 * accurate reports and one for the rest, would each be ordered but not together.)
 * A reporter with several reports on the question gets credit for each.
 */
export type ReportCredit = { userId: string; accurate: boolean };

export async function creditReporters(
  executor: DbExecutor,
  credits: readonly ReportCredit[],
): Promise<void> {
  const perReporter = new Map<string, { resolved: number; accurate: number }>();
  for (const { userId, accurate } of credits) {
    const total = perReporter.get(userId) ?? { resolved: 0, accurate: 0 };
    total.resolved += 1;
    if (accurate) total.accurate += 1;
    perReporter.set(userId, total);
  }

  const ordered = [...perReporter].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  for (const [userId, total] of ordered) {
    await executor
      .update(users)
      .set({
        reportsResolved: sql`${users.reportsResolved} + ${total.resolved}`,
        ...(total.accurate > 0
          ? { reportsAccurate: sql`${users.reportsAccurate} + ${total.accurate}` }
          : {}),
      })
      .where(eq(users.id, userId));
  }
}

export type RejectResult =
  | { status: "resolved" }
  | { status: "already_resolved" }
  | { status: "not_found" };

/**
 * Rejects a report: the moderator judged it unfounded. The report becomes
 * `rejected` and its reporter's resolved counter goes up (not the accurate
 * one). The question is not touched at all and no revision is written: nothing
 * about the question changed.
 */
export async function rejectReport(input: {
  reportId: number;
  moderatorId: string;
}): Promise<RejectResult> {
  return db.transaction(async (tx) => {
    const claimed = await claimReport(tx, input.reportId, "rejected", input.moderatorId);
    if (!claimed) return explainMissedClaim(tx, input.reportId);

    await creditReporters(tx, [{ userId: claimed.userId, accurate: false }]);
    return { status: "resolved" };
  });
}

export type PullTarget = Extract<QuestionStatus, "quarantined" | "retired">;

export type PullResult =
  | { status: "resolved"; closedReportIds: number[]; revisionId: number }
  | { status: "already_resolved" }
  | { status: "not_found" }
  /** The question is already in the requested status; nothing was resolved. */
  | { status: "already_in_status"; currentStatus: QuestionStatus }
  /**
   * The number of pending reports the moderator confirmed is not the number that
   * would close; nothing was resolved. `closeCount` is the real number.
   */
  | { status: "close_count_changed"; closeCount: number };

/**
 * Pulls a question out of play (`quarantined` or `retired`) because of a
 * report. One revision records the change, and ALL of the question's pending
 * reports are closed with it as applied: a question that is withdrawn while
 * three reports still sit under it would leave the queue clogged. Every closed
 * report counts as resolved for its reporter; whether it also counts as
 * accurate is decided by its type (lib/report-credit.ts), not by which report
 * the pull started from.
 *
 * If the question is already in the requested status there is nothing to
 * record, so nothing is resolved: the report stays pending and the moderator
 * decides what else to do with it.
 *
 * The question row is locked (FOR NO KEY UPDATE) before any report row is: two
 * moderators pulling the same question from different reports queue up on that
 * lock instead of deadlocking on each other's report rows, and the second finds
 * its report already closed. NO KEY UPDATE does not block the foreign-key checks
 * of other actions that insert rows pointing at the question.
 *
 * `expectedCloseCount` is how many pending reports the moderator was told would
 * close when they confirmed. That number is what the decision rests on ("3 close"
 * and "1 closes" are different decisions), and the page they confirmed on can be
 * out of date: a report may have arrived or been resolved since. If it is given
 * and is not the number that would really close, nothing is resolved and the
 * real number comes back, so they can decide again. Left out, no check is made.
 */
export async function pullQuestion(input: {
  reportId: number;
  moderatorId: string;
  target: PullTarget;
  expectedCloseCount?: number;
}): Promise<PullResult> {
  const { reportId, moderatorId, target, expectedCloseCount } = input;

  return transaction<PullResult>(async (tx) => {
    // A report's question never changes, so reading it without a lock is safe.
    const [report] = await tx
      .select({ questionId: questionReports.questionId })
      .from(questionReports)
      .where(eq(questionReports.id, reportId))
      .limit(1);
    if (!report) return { status: "not_found" };
    const { questionId } = report;

    const [question] = await tx
      .select({ status: questions.status })
      .from(questions)
      .where(eq(questions.id, questionId))
      .for("no key update");

    const claimed = await claimReport(tx, reportId, "applied", moderatorId);
    if (!claimed) return { status: "already_resolved" };

    if (question.status === target) {
      throw new Rollback<PullResult>({ status: "already_in_status", currentStatus: question.status });
    }

    const siblings = await claimPendingReportsOfQuestion(tx, questionId, "applied", moderatorId);
    const closed = [{ id: claimed.id, userId: claimed.userId, type: claimed.type }, ...siblings];

    if (expectedCloseCount !== undefined && closed.length !== expectedCloseCount) {
      throw new Rollback<PullResult>({ status: "close_count_changed", closeCount: closed.length });
    }

    await tx.update(questions).set({ status: target }).where(eq(questions.id, questionId));

    const [revision] = await tx
      .insert(questionRevisions)
      .values({
        questionId,
        type: "status_changed",
        before: { status: question.status },
        after: { status: target },
        sourceReportIds: closed.map((r) => r.id).sort((a, b) => a - b),
        appliedByUserId: moderatorId,
      })
      .returning({ id: questionRevisions.id });

    // Every report the pull closed counts as resolved; each counts as accurate only if pulling
    // the question bears out what ITS type claims. The trigger has no special standing: which
    // report the moderator started from decides nothing.
    await creditReporters(
      tx,
      closed.map((report) => ({ userId: report.userId, accurate: PULL_VINDICATES[report.type] })),
    );

    return {
      status: "resolved",
      closedReportIds: closed.map((r) => r.id).sort((a, b) => a - b),
      revisionId: revision.id,
    };
  });
}

/** Where the answer to add comes from. */
export type AddAnswerSource =
  /** What the reporting player typed (the report's `user_typed_answer`). */
  | { kind: "typed" }
  /** A wrong answer players keep giving, listed in `rejected_answers`. */
  | { kind: "rejected"; normalizedAnswer: string };

export type AddAnswerResult =
  | { status: "resolved"; answerId: number; answerText: string; revisionId: number }
  | { status: "already_resolved" }
  | { status: "not_found" }
  /** The answer is accepted already; nothing was resolved or written. */
  | { status: "already_accepted" }
  /** The report has no answer that could be added; nothing was resolved. */
  | { status: "no_typed_answer" }
  /** The question has no such rejected answer; nothing was resolved. */
  | { status: "unknown_rejected_answer" };

/**
 * Adds an accepted answer to the reported question because of a report: the
 * answer is inserted (origin `moderator`, never canonical), one `answer_added`
 * revision records it and is linked back from the new row (`revision_id`), the
 * report becomes applied and its reporter is credited as accurate.
 *
 * `answer_text` is what a person reads, so it is the spelling players used, not
 * the normalized form: the typed answer as it was typed (trimmed), or for a
 * rejected answer the spelling players typed most often (found in
 * `game_answers` by normalizing with db/normalize.ts), falling back to the
 * normalized text when no raw spelling is left. Matching still goes through
 * `normalized_answer`.
 *
 * Nothing is resolved unless something changed. If the answer is already
 * accepted (`(question_id, normalized_answer)` is unique) there is no revision
 * to write, so the conflict is swallowed, the report is left pending and the
 * moderator is told: whether it deserves Reject or Pull is their call. The
 * claim comes first and is rolled back with everything else in these cases.
 */
export async function addAnswerFromReport(input: {
  reportId: number;
  moderatorId: string;
  source: AddAnswerSource;
}): Promise<AddAnswerResult> {
  const { reportId, moderatorId, source } = input;

  return transaction<AddAnswerResult>(async (tx) => {
    const claimed = await claimReport(tx, reportId, "applied", moderatorId);
    if (!claimed) return explainMissedClaim(tx, reportId);

    let answerText: string;
    if (source.kind === "typed") {
      const typed = claimed.userTypedAnswer?.trim() ?? "";
      if (!normalizeAnswer(typed)) throw new Rollback<AddAnswerResult>({ status: "no_typed_answer" });
      answerText = typed;
    } else {
      const [listed] = await tx
        .select({ normalizedAnswer: rejectedAnswers.normalizedAnswer })
        .from(rejectedAnswers)
        .where(
          and(
            eq(rejectedAnswers.questionId, claimed.questionId),
            eq(rejectedAnswers.normalizedAnswer, source.normalizedAnswer),
          ),
        )
        .limit(1);
      if (!listed) throw new Rollback<AddAnswerResult>({ status: "unknown_rejected_answer" });

      const rawForms = await findRawForms(claimed.questionId, tx);
      answerText = rawForms.get(listed.normalizedAnswer) ?? listed.normalizedAnswer;
    }

    const normalizedAnswer = normalizeAnswer(answerText);

    const [added] = await tx
      .insert(acceptedAnswers)
      .values({
        questionId: claimed.questionId,
        answerText,
        normalizedAnswer,
        isCanonical: false,
        origin: "moderator",
      })
      .onConflictDoNothing({ target: [acceptedAnswers.questionId, acceptedAnswers.normalizedAnswer] })
      .returning({ id: acceptedAnswers.id });
    if (!added) throw new Rollback<AddAnswerResult>({ status: "already_accepted" });

    const [revision] = await tx
      .insert(questionRevisions)
      .values({
        questionId: claimed.questionId,
        type: "answer_added",
        before: null,
        after: {
          answerId: added.id,
          answerText,
          normalizedAnswer,
          origin: "moderator",
          source: source.kind === "typed" ? "user_typed_answer" : "rejected_answers",
        },
        sourceReportIds: [reportId],
        appliedByUserId: moderatorId,
      })
      .returning({ id: questionRevisions.id });

    await tx.update(acceptedAnswers).set({ revisionId: revision.id }).where(eq(acceptedAnswers.id, added.id));

    await creditReporters(tx, [{ userId: claimed.userId, accurate: true }]);

    return { status: "resolved", answerId: added.id, answerText, revisionId: revision.id };
  });
}
