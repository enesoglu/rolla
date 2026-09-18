import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { recordAnswer } from "../../../lib/record-answer";

type AnswerRequestBody = {
  sessionId?: number;
  questionId?: number;
  answer?: string;
  outcome?: "passed";
};

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  const body = (await request.json()) as AnswerRequestBody;
  const { sessionId, questionId } = body;

  if (!sessionId || !questionId) {
    return NextResponse.json({ error: "sessionId ve questionId zorunlu" }, { status: 400 });
  }

  const result = await recordAnswer({
    userId: authSession.user.id,
    sessionId,
    questionId,
    answer: body.answer,
    explicitPass: body.outcome === "passed",
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "oturumda bu soru yok" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json({ error: "Bu oturum size ait değil" }, { status: 403 });
  }

  return NextResponse.json({ outcome: result.outcome });
}
