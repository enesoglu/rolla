/**
 * Yeni oyun oturumu: oturum satırı + seçilen her soru için önceden yazılmış
 * game_answers satırı (outcome='unanswered'). Route'tan ayrıldı çünkü `auth()`
 * düz testte çağrılamıyor; kimlik doğrulama route'ta kalıyor.
 *
 * `question_stats.shown` BURADA artmaz. Oturum kurulurken hiçbir soru
 * "gösterilmiş" değil: oyuncu /play'i açıp hiç oynamadan kapatabilir (ya da
 * geliştirmede StrictMode / Fast Refresh sayfayı yeniden kurar), 26 sorunun
 * hepsi gösterilmiş sayılırdı ve doğru-bilme oranının paydası şişerdi. `shown`,
 * sorunun oturumda ilk kez sonuçlandığı anda artar (lib/record-answer.ts).
 */
import { gameAnswers, gameSessions, locale as localeEnum } from "../db/schema";
import { db } from "./db";

export type SelectedQuestion = { id: number; letter: string };

/** Havuzun dili; DB enum'undan gelir, olası değerler şemayla aynı kalır. */
export type GameLocale = (typeof localeEnum.enumValues)[number];

/**
 * Who a game belongs to: a signed-in user (`userId`) or a guest
 * (`guestKeyHash`, SHA-256 of the guest cookie; see lib/guest.ts).
 */
export type GameOwner = { userId: string | null; guestKeyHash: string | null };

/**
 * Session ownership. Session ids are guessable numbers and finishing a game
 * returns its answer key, so every read or write of a game checks this.
 * A user owns only their own games; a guest owns only guest games (no user)
 * with the same key hash.
 */
export function ownsSession(
  owner: GameOwner,
  session: { userId: string | null; guestKeyHash: string | null },
): boolean {
  if (owner.userId !== null) return session.userId === owner.userId;
  return (
    owner.guestKeyHash !== null &&
    session.userId === null &&
    session.guestKeyHash === owner.guestKeyHash
  );
}

export async function createGameSession(
  userId: string | null,
  selected: readonly SelectedQuestion[],
  gameLocale: GameLocale = "tr",
  guestKeyHash: string | null = null,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [gameSession] = await tx
      .insert(gameSessions)
      .values({ userId, locale: gameLocale, guestKeyHash: userId === null ? guestKeyHash : null })
      .returning({ id: gameSessions.id });

    if (selected.length > 0) {
      await tx.insert(gameAnswers).values(
        selected.map((q) => ({
          sessionId: gameSession.id,
          questionId: q.id,
          letter: q.letter,
        })),
      );
    }

    return gameSession.id;
  });
}
