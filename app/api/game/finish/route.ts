import { NextResponse } from "next/server";

import { auth } from "../../../../auth";
import { finishGame } from "../../../../lib/finish-game";

type FinishRequestBody = {
  sessionId?: number;
};

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  const body = (await request.json()) as FinishRequestBody;
  const { sessionId } = body;

  if (!sessionId) {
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
