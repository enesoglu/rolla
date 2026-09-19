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

import { questionReports } from "../db/schema";
import type { DbExecutor } from "./db-executor";
import type { ReportType } from "./moderation-types";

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
