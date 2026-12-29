import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { gameAnswers, gameSessions, questionReports, users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { gateSignedIn } from "../../../lib/player-gate";
import { parseReportNote } from "../../../lib/report-note";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";

/** Report types a player can choose. */
const PLAYER_REPORT_TYPES = [
  "alt_answer_valid", // my answer was correct too
  "bad_clue", // clue is broken or unclear
  "wrong_answer", // accepted answer does not match the clue
  "inappropriate", // inappropriate content
] as const;

type PlayerReportType = (typeof PLAYER_REPORT_TYPES)[number];

function isPlayerReportType(value: unknown): value is PlayerReportType {
  return typeof value === "string" && PLAYER_REPORT_TYPES.includes(value as PlayerReportType);
}

function revokedResponse() {
  return NextResponse.json(
    { error: "Revoked members cannot submit reports" },
    { status: 403 },
  );
}

export async function POST(request: Request) {
  // Members only, never guests; closed site -> 503 (lib/player-gate.ts).
  const gate = await gateSignedIn();
  if (!gate.ok) return gate.response;
  const userId = gate.userId;

  // Order: sign-in (401) -> rate limit (429) -> body (400/413). Flooding the
  // report queue must still spend quota.
  const limit = rateLimiter.check("report", userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const sessionId = parseBodyId(body.sessionId);
  const questionId = parseBodyId(body.questionId);
  if (sessionId === null || questionId === null || !isPlayerReportType(body.type)) {
    return NextResponse.json(
      { error: "sessionId, questionId, and a valid type are required" },
      { status: 400 },
    );
  }

  // The note is optional for every report type. Over the limit it is rejected, not cut down.
  const parsedNote = parseReportNote(body.note);
  if (!parsedNote.ok) {
    return NextResponse.json({ error: parsedNote.error }, { status: 400 });
  }

  /**
   * Snapshot the trust score at report time; if the member's contributions
   * have been revoked, reject with 403 before writing anything.
   */
  const [reporter] = await db
    .select({
      trustScore: users.trustScore,
      contributionsRevokedAt: users.contributionsRevokedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if ((reporter?.contributionsRevokedAt ?? null) !== null) return revokedResponse();

  /**
   * The question must come from a session PLAYED by the reporter. This single
   * check verifies session ownership and prevents scanning the question pool to
   * flood reports without playing.
   */
  const [played] = await db
    .select({
      submittedAnswer: gameAnswers.submittedAnswer,
      outcome: gameAnswers.outcome,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(
      and(
        eq(gameAnswers.sessionId, sessionId),
        eq(gameAnswers.questionId, questionId),
        eq(gameSessions.userId, userId),
      ),
    )
    .limit(1);

  if (!played) {
    return NextResponse.json(
      { error: "You did not play this question in this session" },
      { status: 403 },
    );
  }

  const reportKind = body.type;

  /**
   * "My answer was correct too" can only appeal an answer that exists: the
   * form offers it solely for a wrong outcome with a typed answer
   * (app/play/report-controls.tsx). The endpoint decides by the same rule, so
   * an appeal on a passed or unanswered letter never reaches the queue with a
   * null `user_typed_answer` a moderator cannot resolve.
   */
  if (
    reportKind === "alt_answer_valid" &&
    !(played.outcome === "wrong" && Boolean(played.submittedAnswer))
  ) {
    return NextResponse.json(
      { error: "alt_answer_valid requires a wrong answer you typed" },
      { status: 400 },
    );
  }

  /**
   * The checks above are only cheap early refusals; revocation can commit
   * between them and the insert. So the insert runs in a transaction that first
   * takes the member's `users` row FOR KEY SHARE, which a revocation (FOR UPDATE
   * on the same row) cannot overlap, and looks again. Not FOR SHARE: that would
   * also block the counter update of a moderator who holds the very report an
   * `ON CONFLICT` insert of ours waits for, and the two would deadlock. A pending report has no
   * revision, so it needs no question lock.
   */
  const inserted = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ contributionsRevokedAt: users.contributionsRevokedAt })
      .from(users)
      .where(eq(users.id, userId))
      .for("key share");
    if ((locked?.contributionsRevokedAt ?? null) !== null) return null;

    return tx
      .insert(questionReports)
      .values({
        questionId,
        userId: userId,
        type: reportKind,
        userTypedAnswer: played.submittedAnswer,
        sessionId,
        note: parsedNote.note,
        weightAtReport: reporter?.trustScore ?? 0.5,
      })
      // The same member can report a question once per type (unique index).
      // A duplicate submission is not an error and is silently ignored — from
      // the player's perspective "already reported" and "reported" are the same.
      .onConflictDoNothing({
        target: [questionReports.questionId, questionReports.userId, questionReports.type],
      })
      .returning({ id: questionReports.id });
  });

  if (inserted === null) return revokedResponse();

  return NextResponse.json({
    ok: true,
    alreadyReported: inserted.length === 0,
  });
}
