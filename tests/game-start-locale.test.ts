// DB'ye dokunuyor: hedef yerel değilse çalışmayı reddeder. DB'ye dokunan ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));
// Gerçek seçim çalışır; yalnız boş havuz denemesi tek seferlik sonuç verir.
vi.mock("../lib/questions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/questions")>();
  return { ...actual, pickOneQuestionPerLetter: vi.fn(actual.pickOneQuestionPerLetter) };
});

import { POST as startGame } from "../app/api/game/route";
import { auth } from "../auth";
import { gameAnswers, gameSessions, questions } from "../db/schema";
import { db } from "../lib/db";
import { finishGame } from "../lib/finish-game";
import { pickOneQuestionPerLetter } from "../lib/questions";
import { cleanupFixtures, createQuestion, createUser, trackSession, warmPool } from "./support/db-fixtures";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

/**
 * POST /api/game dilsel ayrımı GERÇEK sorgu üzerinden denemeli: fikstür
 * soruları gerçek havuzun yanına yazılır ve route onların arasından seçim
 * yapar. Havuz karışsa test şimdi fark eder, oyuncu sonra.
 */

beforeAll(warmPool);
beforeEach(() => authMock.mockReset());
afterEach(cleanupFixtures);

type StartedGame = {
  status: number;
  body: { sessionId: number; questions: { questionId: number; letter: string }[] };
};

async function callStartGame(body?: unknown, rawBody?: string): Promise<StartedGame> {
  const init: RequestInit = { method: "POST" };
  if (rawBody !== undefined) {
    init.body = rawBody;
  } else if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await startGame(new Request("http://localhost/api/game", init));
  const parsed = { status: response.status, body: await response.json() };

  // Route oturumu kendi oluşturur; temizlik listesine burada eklenmezse
  // kullanıcı/soru silinirken FK'lar patlar.
  if (parsed.status === 200) {
    trackSession(parsed.body.sessionId);
  }
  return parsed;
}

/** İki havuz, aynı harften birer soruyla: karışsa yanlış havuzdan 'a' gelirdi. */
async function seedBothPools() {
  return {
    tr: {
      a: await createQuestion("a", { status: "active" }),
    },
    en: {
      a: await createQuestion("a", { status: "active", locale: "en" }),
      w: await createQuestion("w", { status: "active", locale: "en" }),
    },
  };
}

/** Yanıttaki her soru istenen dilde mi — DB'den, yanıttan değil. */
async function localesOfQuestionIds(ids: number[]): Promise<string[]> {
  const rows = await db
    .select({ id: questions.id, locale: questions.locale })
    .from(questions)
    .where(inArray(questions.id, ids));
  return rows.map((row) => row.locale);
}

describe("POST /api/game — dil seçimi", () => {
  it("gövdesiz istek Türkçe kurar: davranış ve oturum dili değişmez", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    await seedBothPools();

    const game = await callStartGame();

    expect(game.status).toBe(200);
    expect(game.body.questions.map((q) => q.letter)).toContain("a");
    const locales = await localesOfQuestionIds(game.body.questions.map((q) => q.questionId));
    expect(locales.every((locale) => locale === "tr")).toBe(true);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.body.sessionId));
    expect(session.locale).toBe("tr");
  });

  it("locale: 'en' yalnız İngilizce havuzdan kurar ve oturuma 'en' yazar", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const pools = await seedBothPools();

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(200);
    const letters = game.body.questions.map((q) => q.letter).sort();
    // 'w' yalnız İngilizce halkada vardır: fikstür onu havuza koydu, oyun aldı.
    expect(letters).toContain("w");
    // 'ç' yalnız Türkçede vardır; en oyunda asla görünemez.
    expect(letters).not.toContain("ç");

    const ids = game.body.questions.map((q) => q.questionId);
    expect(ids).not.toContain(pools.tr.a);
    // Yanıttaki her soru gerçekten en havuzundandır — DB'den doğrulanır.
    expect(await localesOfQuestionIds(ids)).toEqual(
      game.body.questions.map(() => "en"),
    );

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.body.sessionId));
    expect(session.locale).toBe("en");
  });

  it("iki havuz asla karışmaz: Türkçe oyunda 'w' ve en soruları yok", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const pools = await seedBothPools();

    const game = await callStartGame({ locale: "tr" });

    expect(game.status).toBe(200);
    // Fikstür aktif bir tr 'a' koydu: bu harf mutlaka döner. Aynı harfin en
    // sorusu da havuzda — karışma burada yakalanır, çünkü 'a' grubundan
    // yalnız tr sorular seçilebilir.
    const letters = game.body.questions.map((q) => q.letter);
    expect(letters).toContain("a");
    expect(letters).not.toContain("w");

    const ids = game.body.questions.map((q) => q.questionId);
    expect(ids).not.toContain(pools.en.a);
    expect(ids).not.toContain(pools.en.w);
    expect(await localesOfQuestionIds(ids)).toEqual(
      game.body.questions.map(() => "tr"),
    );

    // Oyunun fiilen oynayacağı satırlar da (game_answers) tek dilden.
    const played = await db
      .select({ questionId: gameAnswers.questionId, locale: questions.locale })
      .from(gameAnswers)
      .innerJoin(questions, eq(gameAnswers.questionId, questions.id))
      .where(eq(gameAnswers.sessionId, game.body.sessionId));
    expect(played.length).toBeGreaterThan(0);
    expect(played.every((row) => row.locale === "tr")).toBe(true);

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.body.sessionId));
    expect(session.locale).toBe("tr");
  });

  it.each(["de", "TR", 7, null])("bilinmeyen locale (%p) 400 döner ve hiçbir şey yazmaz", async (locale) => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });

    const game = await callStartGame({ locale });

    expect(game.status).toBe(400);

    const sessions = await db.select().from(gameSessions).where(eq(gameSessions.userId, userId));
    expect(sessions).toHaveLength(0);
  });

  it("havuz boşsa 503 döner ve oturum açmaz", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });
    vi.mocked(pickOneQuestionPerLetter).mockReturnValueOnce([]);

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(503);
    expect(await db.select().from(gameSessions).where(eq(gameSessions.userId, userId))).toHaveLength(0);
  });

  it("biten İngilizce oyunun cevap anahtarı İngilizce alfabe sırasında", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });
    await seedBothPools();

    const game = await callStartGame({ locale: "en" });
    const finished = await finishGame({ userId, sessionId: game.body.sessionId });

    // Türkçe alfabede 'w' yoktur (indeks -1): yanlış alfabeyle başa geçerdi.
    const letters = finished.status === "ok" ? finished.result.answerKey.map((k) => k.letter) : [];
    expect(letters.indexOf("a")).toBe(0);
    expect(letters.indexOf("w")).toBeGreaterThan(0);
  });

  it("bozuk JSON gövde 400 döner", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });

    const game = await callStartGame(undefined, "{locale:");

    expect(game.status).toBe(400);
  });

  it.each(["null", "7", '"en"', "[]"])("nesne olmayan JSON gövde (%s) 400 döner", async (rawBody) => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });

    const game = await callStartGame(undefined, rawBody);

    expect(game.status).toBe(400);
  });

  it("girişsiz istek 401 döner (pilot kuralı değişmez)", async () => {
    authMock.mockResolvedValue(null);

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(401);
  });
});
