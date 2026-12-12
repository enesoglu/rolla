import { NextResponse } from "next/server";

import { auth } from "../../../../auth";
import { finishGame } from "../../../../lib/finish-game";
import { rateLimiter, rateLimitResponse } from "../../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../../lib/read-json-body";

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  // Sıra: giriş (401) → limit (429) → gövde (400/413). Süre dolunca otomatik
  // bitirme denemesi İLK başarısızlıktan sonra susar; tekrar deneme elle kalır
  // (lib/finish-flow.ts). Limit, işte o elle hızlı tekrarları dizginler.
  const limit = rateLimiter.check("finish", authSession.user.id);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const sessionId = parseBodyId(parsed.body.sessionId);
  if (sessionId === null) {
    return NextResponse.json({ error: "sessionId zorunlu" }, { status: 400 });
  }

  const outcome = await finishGame({ userId: authSession.user.id, sessionId });

  if (outcome.status === "not_found") {
    return NextResponse.json({ error: "oturum bulunamadı" }, { status: 404 });
  }
  if (outcome.status === "forbidden") {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
  }

  return NextResponse.json(outcome.result);
}
