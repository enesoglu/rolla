import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { locale as localeEnum, questions } from "../../../db/schema";
import { createGameSession, type GameLocale } from "../../../lib/create-game";
import { db } from "../../../lib/db";
import { guestCookie } from "../../../lib/guest";
import { guestFuse } from "../../../lib/guest-fuse";
import { gatePlayer } from "../../../lib/player-gate";
import { pickOneQuestionPerLetter } from "../../../lib/questions";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { readJsonBody } from "../../../lib/read-json-body";
import { tripFuse } from "../../../lib/site-mode";

/** Şemanın locale enum'u: olası değerlerin tek listesi buradan gelir. */
const GAME_LOCALES = localeEnum.enumValues;

type GameRequestBody = { locale?: unknown };

export async function POST(request: Request) {
  // Who is playing: a signed-in user, or a guest when the site is open
  // (lib/player-gate.ts). A guest without a key gets one here.
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: true });
  if (!gate.ok) return gate.response;

  // Sıra: kapı (401/503) → limit (429) → gövde (400/413). Limit gövdeden önce:
  // bozuk gövde yollayan bir istemci de kotayı yakmalı. Misafirler IP başına
  // sayılır.
  const limit = rateLimiter.check(gate.guest ? "guest-game-start" : "game-start", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  // The fuse: too many guest games site-wide in one minute flips the site to
  // login-only until an admin reopens it. This guest is already turned away.
  if (gate.guest && guestFuse.record()) {
    if (await tripFuse("Misafir oyunu sınırı aşıldı (dakikada 60)")) {
      console.warn("[site-mode] guest fuse blew: site switched to login");
    }
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  // İstemci bugüne dek gövde göndermedi; gövdesiz istek Türkçe demektir ve
  // eski davranışın ta kendisidir. Gövde varsa ama JSON bozuksa sessizce tr
  // saymak istemci hatasını maskeler — 400 ile reddedilir. `null`, sayı,
  // dizi de geçerli JSON'dur ama istek gövdesi değildir.
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body: GameRequestBody = parsed.body;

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
  const sessionId = await createGameSession(
    gate.owner.userId,
    selected,
    gameLocale,
    gate.owner.guestKeyHash,
  );

  const response = NextResponse.json({
    sessionId,
    questions: selected.map((q) => ({
      questionId: q.id,
      letter: q.letter,
      clue: q.clue,
    })),
  });
  if (gate.newGuestKey) {
    const cookie = guestCookie(gate.newGuestKey);
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  return response;
}
