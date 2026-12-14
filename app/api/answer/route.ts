import { NextResponse } from "next/server";

import { ANSWER_MAX_LENGTH, isAnswerTooLong } from "../../../lib/answer-length";
import { gatePlayer } from "../../../lib/player-gate";
import { recordAnswer } from "../../../lib/record-answer";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";

export async function POST(request: Request) {
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: false });
  if (!gate.ok) return gate.response;

  // Sıra: kapı (401/503) → limit (429) → gövde (400/413). 429 hiçbir şey
  // yazmadan döner. Misafirler IP başına sayılır.
  const limit = rateLimiter.check(gate.guest ? "guest-answer" : "answer", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const sessionId = parseBodyId(body.sessionId);
  const questionId = parseBodyId(body.questionId);
  if (sessionId === null || questionId === null) {
    return NextResponse.json({ error: "sessionId ve questionId zorunlu" }, { status: 400 });
  }

  // Cevap yok olabilir (pas). Varsa metin olmalı ve kısa: recordAnswer'a
  // sayı ya da 10 KB'lık metin sızması 500'e kadar gider, üstelik eşleşme
  // her zaman kısa cevaplar üzerinden yapılır.
  const answer = body.answer;
  if (answer !== undefined && typeof answer !== "string") {
    return NextResponse.json({ error: "answer bir metin olmalı" }, { status: 400 });
  }
  if (answer !== undefined && isAnswerTooLong(answer)) {
    return NextResponse.json(
      { error: `Cevap en fazla ${ANSWER_MAX_LENGTH} karakter olabilir` },
      { status: 400 },
    );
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
    return NextResponse.json({ error: "oturumda bu soru yok" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
  }
  if (result.status === "finished") {
    return NextResponse.json({ error: "Oyun sona erdi" }, { status: 409 });
  }

  return NextResponse.json({ outcome: result.outcome });
}
