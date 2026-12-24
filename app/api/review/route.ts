import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { requireModerator } from "../../../lib/require-moderator";
import {
  canReviewQuestion,
  countJudgedToday,
  pickReviewQuestion,
  recordReview,
  type Verdict,
} from "../../../lib/review-queue";
import { REVOKED_MEMBER_MESSAGE } from "../../../lib/submit-review";

/** The three verdicts a member can submit. */
const VERDICTS = ["sound", "broken", "unsure"] as const;

function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && VERDICTS.includes(value as Verdict);
}

/**
 * A member whose contributions were revoked can no longer participate in
 * reviews (revoking all of a member's contributions invalidates their reviews
 * too). Closed on both GET and POST: no queue items and no verdicts accepted.
 */
async function isContributionsRevoked(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ revokedAt: users.contributionsRevokedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return (row?.revokedAt ?? null) !== null;
}

export async function GET() {
  // Clue review is for moderators and admins only (401 / 403 otherwise).
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;
  const userId = gate.userId;

  // Order: role (401/403) -> rate limit (429) -> revocation (403). GET has no body.
  const limit = rateLimiter.check("review", userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  if (await isContributionsRevoked(userId)) {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  const [question, judgedToday] = await Promise.all([
    pickReviewQuestion(userId),
    countJudgedToday(userId),
  ]);

  return NextResponse.json({
    // Chosen by the server; queue logic lives in lib/review-queue.ts. null = empty.
    question: question && {
      questionId: question.questionId,
      locale: question.locale,
      letter: question.letter,
      clue: question.clue,
      answer: question.answer,
    },
    judgedToday,
  });
}

export async function POST(request: Request) {
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;
  const userId = gate.userId;

  // Order: role (401/403) -> rate limit (429) -> body (400/413) -> gates (403).
  // Flooding the queue with verdicts must still spend quota.
  const limit = rateLimiter.check("review", userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const questionId = parseBodyId(body.questionId);
  if (questionId === null || !isVerdict(body.verdict)) {
    return NextResponse.json(
      { error: "questionId and a valid verdict (sound, broken, unsure) are required" },
      { status: 400 },
    );
  }

  if (await isContributionsRevoked(userId)) {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  /**
   * Questions picked by GET pass the same gate on POST (server picks the
   * question, not the client): the question must be active AND in one of the
   * member's own finished games. This blocks scanning the pool to mass-judge
   * questions; if a test skips this check (and its counterpart in
   * lib/review-queue.ts), it turns red. This pre-read is a fast refusal; the
   * AUTHORITATIVE decision runs under lock inside recordReview below so nothing
   * is written if the question was pulled or the member was revoked in flight.
   */
  if (!(await canReviewQuestion(userId, questionId))) {
    return NextResponse.json(
      { error: "You did not play this question in a finished game" },
      { status: 403 },
    );
  }

  const result = await recordReview({
    userId: userId,
    questionId,
    verdict: body.verdict,
  });

  // Gates under lock: world changed while waiting.
  if (result.status === "question_not_active") {
    return NextResponse.json(
      { error: "Question is not active for review" },
      { status: 403 },
    );
  }
  if (result.status === "member_revoked") {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  // Passed gate but row vanished before update: rare, honest 404.
  if (result.status === "question_gone") {
    return NextResponse.json({ error: "Question not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
