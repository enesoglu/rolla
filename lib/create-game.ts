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

export async function createGameSession(
  userId: string,
  selected: readonly SelectedQuestion[],
  gameLocale: GameLocale = "tr",
): Promise<number> {
  return db.transaction(async (tx) => {
    const [gameSession] = await tx
      .insert(gameSessions)
      .values({ userId, locale: gameLocale })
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
