import { NextResponse } from "next/server";

import { finishGame } from "../../../../lib/finish-game";
import { gatePlayer } from "../../../../lib/player-gate";
import { rateLimiter, rateLimitResponse } from "../../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../../lib/read-json-body";

export async function POST(request: Request) {
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: false });
  if (!gate.ok) return gate.response;

  // Order: gate (401/503) -> rate limit (429) -> body (400/413). Auto-finish
  // on timer expiry stops after the first failure; retries remain manual
  // (lib/finish-flow.ts). The rate limit throttles rapid manual retries.
  const limit = rateLimiter.check(gate.guest ? "guest-finish" : "finish", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const sessionId = parseBodyId(parsed.body.sessionId);
  if (sessionId === null) {
    return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
  }

  const outcome = await finishGame({
    userId: gate.owner.userId,
    guestKeyHash: gate.owner.guestKeyHash,
    sessionId,
  });

  if (outcome.status === "not_found") {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }
  if (outcome.status === "forbidden") {
    return NextResponse.json({ error: "Session does not belong to you" }, { status: 403 });
  }

  return NextResponse.json(outcome.result);
}
