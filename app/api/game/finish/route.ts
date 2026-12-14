import { NextResponse } from "next/server";

import { finishGame } from "../../../../lib/finish-game";
import { gatePlayer } from "../../../../lib/player-gate";
import { rateLimiter, rateLimitResponse } from "../../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../../lib/read-json-body";

export async function POST(request: Request) {
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: false });
  if (!gate.ok) return gate.response;

  // Sıra: kapı (401/503) → limit (429) → gövde (400/413). Süre dolunca otomatik
  // bitirme denemesi İLK başarısızlıktan sonra susar; tekrar deneme elle kalır
  // (lib/finish-flow.ts). Limit, işte o elle hızlı tekrarları dizginler.
  const limit = rateLimiter.check(gate.guest ? "guest-finish" : "finish", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const sessionId = parseBodyId(parsed.body.sessionId);
  if (sessionId === null) {
    return NextResponse.json({ error: "sessionId zorunlu" }, { status: 400 });
  }

  const outcome = await finishGame({
    userId: gate.owner.userId,
    guestKeyHash: gate.owner.guestKeyHash,
    sessionId,
  });

  if (outcome.status === "not_found") {
    return NextResponse.json({ error: "oturum bulunamadı" }, { status: 404 });
  }
  if (outcome.status === "forbidden") {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
  }

  return NextResponse.json(outcome.result);
}
