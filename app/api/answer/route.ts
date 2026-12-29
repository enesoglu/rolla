import { NextResponse } from "next/server";

import { isAnswerTooLong } from "../../../lib/answer-length";
import { gatePlayer } from "../../../lib/player-gate";
import { recordAnswer } from "../../../lib/record-answer";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";

export async function POST(request: Request) {
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: false });
  if (!gate.ok) return gate.response;

  // Order: gate (401/503) -> rate limit (429) -> body (400/413). 429 returns
  // without writing anything. Guests are counted per IP.
  const limit = rateLimiter.check(gate.guest ? "guest-answer" : "answer", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const sessionId = parseBodyId(body.sessionId);
  const questionId = parseBodyId(body.questionId);
  if (sessionId === null || questionId === null) {
    return NextResponse.json({ error: "sessionId and questionId are required" }, { status: 400 });
  }

  // Answer may be omitted (pass). When present it must be a short string:
  // passing a number or 10 KB string to recordAnswer would cause 500s, and
  // matching only ever compares short answers.
  const answer = body.answer;
  if (answer !== undefined && typeof answer !== "string") {
    return NextResponse.json({ error: "answer must be a string" }, { status: 400 });
  }
  if (answer !== undefined && isAnswerTooLong(answer)) {
    return NextResponse.json({ error: "answer exceeds maximum length" }, { status: 400 });
  }

  const result = await recordAnswer({
    userId: gate.owner.userId,
    guestKeyHash: gate.owner.guestKeyHash,
    sessionId,
    questionId,
    answer,
    explicitPass: body.outcome === "passed",
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "Question not found in session" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json({ error: "Session does not belong to you" }, { status: 403 });
  }
  if (result.status === "finished") {
    return NextResponse.json({ error: "Game has already ended" }, { status: 409 });
  }
  if (result.status === "out_of_turn") {
    return NextResponse.json({ error: "Question is not the current turn" }, { status: 409 });
  }

  return NextResponse.json({ outcome: result.outcome });
}
