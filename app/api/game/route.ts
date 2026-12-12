import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { locale as localeEnum, questions } from "../../../db/schema";
import { createGameSession, type GameLocale } from "../../../lib/create-game";
import { db } from "../../../lib/db";
import { pickOneQuestionPerLetter } from "../../../lib/questions";

/** Şemanın locale enum'u: olası değerlerin tek listesi buradan gelir. */
const GAME_LOCALES = localeEnum.enumValues;

type GameRequestBody = { locale?: unknown };

export async function POST(request: Request) {
  // Pilot kapalı devre: oyun oynamak için giriş şart. Oturumu kullanıcıya
  // bağlamak ayrıca şikâyetlerin ve güven skorunun dayanağı.
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }
  const userId = session.user.id;

  // İstemci bugüne dek gövde göndermedi; gövdesiz istek Türkçe demektir ve
  // eski davranışın ta kendisidir. Gövde varsa ama JSON bozuksa sessizce tr
  // saymak istemci hatasını maskeler — 400 ile reddedilir.
  const rawBody = await request.text();
  let parsed: unknown = {};
  if (rawBody.trim()) {
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Gövde geçerli JSON değil" }, { status: 400 });
    }
  }
  // `null`, sayı, dizi de geçerli JSON'dur ama istek gövdesi değildir.
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return NextResponse.json({ error: "Gövde bir JSON nesnesi olmalı" }, { status: 400 });
  }
  const body: GameRequestBody = parsed;

  // Eksik locale = tr. Bilinmeyen değer 400: yanlış dil sessizce Türkçe
  // havuza düşerse oyuncu hiç anlamadığı sorularla oynar.
  if (body.locale !== undefined && !GAME_LOCALES.includes(body.locale as GameLocale)) {
    return NextResponse.json({ error: "Bilinmeyen locale" }, { status: 400 });
  }
  const gameLocale: GameLocale = (body.locale as GameLocale | undefined) ?? "tr";

  // Oyun yalnız kendi dilinin havuzundan kurulur; iki havuz asla karışmaz.
  const activeQuestions = await db
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(and(eq(questions.status, "active"), eq(questions.locale, gameLocale)));

  const selected = pickOneQuestionPerLetter(activeQuestions);
  // Boş havuz (ör. henüz yüklenmemiş İngilizce) oynanamaz bir oturum üretmesin.
  if (selected.length === 0) {
    return NextResponse.json({ error: "Bu dilde oynanacak soru yok" }, { status: 503 });
  }
  const sessionId = await createGameSession(userId, selected, gameLocale);

  return NextResponse.json({
    sessionId,
    questions: selected.map((q) => ({
      questionId: q.id,
      letter: q.letter,
      clue: q.clue,
    })),
  });
}
