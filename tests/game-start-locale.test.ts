// Touches the DB: refuses to run against a non-local target. Must appear
// BEFORE the first import that reaches the DB (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));
// Real selection runs; only the empty-pool test injects a one-off result.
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
 * POST /api/game must test locale isolation through the REAL query: fixture
 * questions are inserted alongside the real pool and the route picks from them.
 * If pools ever cross, this test catches it before players do.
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

  // The route creates the session itself; if not tracked here, deleting the
  // user/questions hits FK constraints during cleanup.
  if (parsed.status === 200) {
    trackSession(parsed.body.sessionId);
  }
  return parsed;
}

/** Two pools with a shared letter: cross-contamination would pick the wrong 'a'. */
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

/** Checks the locale of each returned question from the DB, not the response. */
async function localesOfQuestionIds(ids: number[]): Promise<string[]> {
  const rows = await db
    .select({ id: questions.id, locale: questions.locale })
    .from(questions)
    .where(inArray(questions.id, ids));
  return rows.map((row) => row.locale);
}

describe("POST /api/game — locale selection", () => {
  it("request without body starts a Turkish game: default behavior and session locale unchanged", async () => {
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

  it("locale: 'en' draws only from the English pool and records 'en' on the session", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const pools = await seedBothPools();

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(200);
    const letters = game.body.questions.map((q) => q.letter).sort();
    // 'w' exists only in the English ring: the fixture seeded it, the game dealt it.
    expect(letters).toContain("w");
    // 'ç' exists only in Turkish; it must never appear in an English game.
    expect(letters).not.toContain("ç");

    const ids = game.body.questions.map((q) => q.questionId);
    expect(ids).not.toContain(pools.tr.a);
    // Every returned question is truly from the en pool — verified from the DB.
    expect(await localesOfQuestionIds(ids)).toEqual(
      game.body.questions.map(() => "en"),
    );

    const [session] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, game.body.sessionId));
    expect(session.locale).toBe("en");
  });

  it("pools never mix: Turkish games have no 'w' and no English questions", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const pools = await seedBothPools();

    const game = await callStartGame({ locale: "tr" });

    expect(game.status).toBe(200);
    // Fixture inserted an active tr 'a': it must be returned. An en 'a' is also
    // in the pool — mixing would be caught here since only tr questions may be picked.
    const letters = game.body.questions.map((q) => q.letter);
    expect(letters).toContain("a");
    expect(letters).not.toContain("w");

    const ids = game.body.questions.map((q) => q.questionId);
    expect(ids).not.toContain(pools.en.a);
    expect(ids).not.toContain(pools.en.w);
    expect(await localesOfQuestionIds(ids)).toEqual(
      game.body.questions.map(() => "tr"),
    );

    // Rows actually played (game_answers) are also from a single language.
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

  it.each(["de", "TR", 7, null])("unknown locale (%p) returns 400 and writes nothing", async (locale) => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });

    const game = await callStartGame({ locale });

    expect(game.status).toBe(400);

    const sessions = await db.select().from(gameSessions).where(eq(gameSessions.userId, userId));
    expect(sessions).toHaveLength(0);
  });

  it("empty pool returns 503 and creates no session", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });
    vi.mocked(pickOneQuestionPerLetter).mockReturnValueOnce([]);

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(503);
    expect(await db.select().from(gameSessions).where(eq(gameSessions.userId, userId))).toHaveLength(0);
  });

  it("finished English game answer key follows English alphabet order", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });
    await seedBothPools();

    const game = await callStartGame({ locale: "en" });
    const finished = await finishGame({ userId, sessionId: game.body.sessionId });

    // Turkish alphabet has no 'w' (index -1): the wrong alphabet would sort it before 'a'.
    const letters = finished.status === "ok" ? finished.result.answerKey.map((k) => k.letter) : [];
    expect(letters.indexOf("a")).toBe(0);
    expect(letters.indexOf("w")).toBeGreaterThan(0);
  });

  it("malformed JSON body returns 400", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });

    const game = await callStartGame(undefined, "{locale:");

    expect(game.status).toBe(400);
  });

  it.each(["null", "7", '"en"', "[]"])("non-object JSON body (%s) returns 400", async (rawBody) => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });

    const game = await callStartGame(undefined, rawBody);

    expect(game.status).toBe(400);
  });

  it("unauthenticated request returns 401", async () => {
    authMock.mockResolvedValue(null);

    const game = await callStartGame({ locale: "en" });

    expect(game.status).toBe(401);
  });
});
