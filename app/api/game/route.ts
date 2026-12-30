import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { gameSessions, locale as localeEnum, questions } from "../../../db/schema";
import { createGameSession, gameElapsedMs, type GameLocale } from "../../../lib/create-game";
import { db } from "../../../lib/db";
import { guestCookie } from "../../../lib/guest";
import { guestFuse } from "../../../lib/guest-fuse";
import { gatePlayer } from "../../../lib/player-gate";
import { pickOneQuestionPerLetter } from "../../../lib/questions";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { readJsonBody } from "../../../lib/read-json-body";
import { findRunningGame } from "../../../lib/running-game";
import { tripFuse } from "../../../lib/site-mode";

/** Schema's locale enum: the single source of valid values. */
const GAME_LOCALES = localeEnum.enumValues;

type GameRequestBody = { locale?: unknown };

/** The caller's unfinished game in `?locale=`, or `{ game: null }` (lib/running-game.ts). */
export async function GET(request: Request) {
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: true });
  if (!gate.ok) return gate.response;

  const limit = rateLimiter.check("game-resume", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const locale = new URL(request.url).searchParams.get("locale") ?? "tr";
  if (!GAME_LOCALES.includes(locale as GameLocale)) {
    return NextResponse.json({ error: "Unknown locale" }, { status: 400 });
  }

  // A guest without a key has no games; the key itself is issued at game start.
  const game =
    gate.newGuestKey === null ? await findRunningGame(gate.owner, locale as GameLocale) : null;
  return NextResponse.json({ game }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  // Who is playing: a signed-in user, or a guest when the site is open
  // (lib/player-gate.ts). A guest without a key gets one here.
  const gate = await gatePlayer(request, { allowGuest: true, issueGuestKey: true });
  if (!gate.ok) return gate.response;

  // Order: gate (401/503) -> rate limit (429) -> body (400/413). Rate limit runs
  // before body parsing so malformed payloads still spend quota. Guests are
  // counted per IP.
  const limit = rateLimiter.check(gate.guest ? "guest-game-start" : "game-start", gate.rateKey);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  // Historically the client sent no body; an empty request defaults to Turkish.
  // Invalid JSON or non-object JSON (`null`, number, array) returns 400 rather
  // than silently falling back to tr and masking client bugs.
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body: GameRequestBody = parsed.body;

  // Missing locale defaults to tr. Unknown values return 400 so a bad locale
  // does not silently fall into the Turkish pool.
  if (body.locale !== undefined && !GAME_LOCALES.includes(body.locale as GameLocale)) {
    return NextResponse.json({ error: "Unknown locale" }, { status: 400 });
  }
  const gameLocale: GameLocale = (body.locale as GameLocale | undefined) ?? "tr";

  // Games draw strictly from their own locale's pool; pools never mix.
  const activeQuestions = await db
    .select({ id: questions.id, letter: questions.letter, clue: questions.clue })
    .from(questions)
    .where(and(eq(questions.status, "active"), eq(questions.locale, gameLocale)));

  const selected = pickOneQuestionPerLetter(activeQuestions);
  // An empty pool (e.g., an unloaded locale) must not create an unplayable session.
  if (selected.length === 0) {
    return NextResponse.json(
      { error: "No active questions available for this locale" },
      { status: 503 },
    );
  }
  // The fuse: too many guest games site-wide in one minute flips the site to
  // login-only until an admin reopens it. Reserved only after validation and
  // question selection so rejected requests cannot trip it.
  let releaseFuse: (() => void) | null = null;
  if (gate.guest) {
    const reservation = guestFuse.reserve();
    if (!reservation.ok) {
      if (await tripFuse("Guest game limit exceeded (60 per minute)")) {
        console.warn("[site-mode] guest fuse blew: site switched to login");
      }
      return NextResponse.json({ error: "Sign-in required" }, { status: 401 });
    }
    releaseFuse = reservation.release;
  }

  let game: Awaited<ReturnType<typeof createGameSession>>;
  try {
    game = await createGameSession(
      gate.owner.userId,
      selected,
      gameLocale,
      gate.owner.guestKeyHash,
    );
  } catch (error) {
    releaseFuse?.();
    throw error;
  }

  const [{ elapsedMs }] = await db
    .select({ elapsedMs: gameElapsedMs })
    .from(gameSessions)
    .where(eq(gameSessions.id, game.sessionId));
  const response = NextResponse.json({ ...game, elapsedMs });
  if (gate.newGuestKey) {
    const cookie = guestCookie(gate.newGuestKey);
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  return response;
}
