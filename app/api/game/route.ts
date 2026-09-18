import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { questions } from "../../../db/schema";
import { createGameSession } from "../../../lib/create-game";
import { db } from "../../../lib/db";
import { pickOneQuestionPerLetter } from "../../../lib/questions";

export async function POST() {
  // Pilot kapalı devre: oyun oynamak için giriş şart. Oturumu kullanıcıya
  // bağlamak ayrıca şikâyetlerin ve güven skorunun dayanağı.
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }
  const userId = session.user.id;

  const activeQuestions = await db
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(eq(questions.status, "active"));

  const selected = pickOneQuestionPerLetter(activeQuestions);
  const sessionId = await createGameSession(userId, selected);

  return NextResponse.json({
    sessionId,
    questions: selected.map((q) => ({
      questionId: q.id,
      letter: q.letter,
      clue: q.clue,
    })),
  });
}
