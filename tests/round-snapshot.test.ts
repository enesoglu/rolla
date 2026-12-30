import "./support/require-local-database";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { GET as resumeGame, POST as startGame } from "../app/api/game/route";
import { acceptedAnswers, gameAnswers, gameSessions, questions, questionStats, users } from "../db/schema";
import { syncClues } from "../db/sync-clues";
import { finishGame } from "../lib/finish-game";
import { recordAnswer } from "../lib/record-answer";
import { createThrowawayDatabase, type ThrowawayDb } from "./support/throwaway-db";

const userId = "round-snapshot-test";
let tw: ThrowawayDb;

vi.mock("../auth", () => ({ auth: async () => ({ user: { id: userId } }) }));
vi.mock("../lib/db", () => ({ get db() { return tw.db; } }));

beforeAll(async () => {
  tw = await createThrowawayDatabase("round_snapshot");
  await tw.db.insert(users).values({ id: userId });
});

afterAll(async () => {
  await tw?.drop();
});

const gameUrl = "http://localhost/api/game?locale=en";
const originalClue = "An upholstered seat for several people.";

async function dealEnglishGame() {
  const response = await startGame(new Request(gameUrl, {
    method: "POST",
    body: JSON.stringify({ locale: "en" }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

it("keeps the dealt clue, accepted alternatives, and answer key through a clue sync", async () => {
  const [question] = await tw.db.insert(questions).values({
    locale: "en", letter: "s", clue: originalClue, status: "active", sourceEntryId: 101,
  }).returning({ id: questions.id });
  const questionId = question.id;
  await tw.db.insert(acceptedAnswers).values([
    { questionId, answerText: "settee", normalizedAnswer: "settee", isCanonical: true },
    { questionId, answerText: "sofa", normalizedAnswer: "sofa" },
  ]);

  const dealt = await dealEnglishGame();
  const dealtClue = { questionId, letter: "s", clue: originalClue };
  expect(dealt.questions).toEqual([dealtClue]);

  await tw.db.transaction((tx) => syncClues(tx, {
    locale: "en",
    files: [{ path: "sync.jsonl", rows: [{
      letter: "s", source_entry_id: 101, clue: "A seat suspended from a frame.", accepted: ["swing"],
    }] }],
  }));
  const liveAnswers = await tw.db.select({ text: acceptedAnswers.answerText }).from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, questionId));
  expect(liveAnswers).toEqual([{ text: "swing" }]);

  const { game } = await (await resumeGame(new Request(gameUrl))).json();
  expect(game.sessionId).toBe(dealt.sessionId);
  expect(game.questions).toEqual([{ ...dealtClue, outcome: "unanswered" }]);

  const session = { sessionId: dealt.sessionId, userId };
  expect(await recordAnswer({ ...session, questionId, answer: "sofa", explicitPass: false }))
    .toEqual({ status: "ok", outcome: "correct" });
  const finished = await finishGame(session);
  expect(finished).toMatchObject({ status: "ok", result: {
    correctCount: 1,
    answerKey: [{ ...dealtClue, submittedAnswer: "sofa", correctAnswer: "settee", outcome: "correct" }],
  } });
  expect(await finishGame(session)).toEqual(finished);

  const next = await dealEnglishGame();
  expect(next.questions).toEqual([{ ...dealtClue, clue: "A seat suspended from a frame." }]);
});

it("counts a half-second first pass on B after spending 20 seconds on A in a legacy round", async () => {
  const [a, b] = await tw.db.insert(questions).values([
    { letter: "a", clue: "A test clue" },
    { letter: "b", clue: "B test clue" },
  ]).returning({ id: questions.id });
  await tw.db.insert(acceptedAnswers).values({
    questionId: a.id, answerText: "armut", normalizedAnswer: "armut", isCanonical: true,
  });
  const [{ sessionId }] = await tw.db.insert(gameSessions).values({
    userId, startedAt: sql`now() - interval '20 seconds'`,
  }).returning({ sessionId: gameSessions.id });
  await tw.db.insert(gameAnswers).values([
    { sessionId, letter: "a", questionId: a.id },
    { sessionId, letter: "b", questionId: b.id },
  ]);

  const { game } = await (await resumeGame(new Request("http://localhost/api/game"))).json();
  expect(game.questions).toContainEqual({
    questionId: a.id, letter: "a", clue: "A test clue", outcome: "unanswered",
  });
  const session = { sessionId, userId };
  expect(await recordAnswer({ ...session, questionId: a.id, answer: "armut", explicitPass: false }))
    .toEqual({ status: "ok", outcome: "correct" });
  const [first] = await tw.db.update(gameAnswers)
    .set({ answeredAt: sql`now() - interval '500 milliseconds'` })
    .where(and(eq(gameAnswers.sessionId, sessionId), eq(gameAnswers.questionId, a.id)))
    .returning({ elapsedMs: gameAnswers.elapsedMs });
  expect(first.elapsedMs).toBeGreaterThanOrEqual(20_000);

  expect(await recordAnswer({ ...session, questionId: b.id, answer: "", explicitPass: true }))
    .toEqual({ status: "ok", outcome: "passed" });
  const [stats] = await tw.db.select().from(questionStats).where(eq(questionStats.questionId, b.id));
  expect(stats.instantPass).toBe(1);
  expect(await finishGame(session)).toMatchObject({ status: "ok", result: {
    answerKey: [{ clue: "A test clue", correctAnswer: "armut" }, { clue: "B test clue", correctAnswer: null }],
  } });
});

it("returns the database time spent dealing on both start and immediate resume", async () => {
  await tw.db.insert(questions).values({ locale: "en", letter: "a", clue: "A clue", status: "active" });
  // Simulate the time a slow deal spends between the session and answer inserts.
  await tw.db.execute(sql`
    create function simulate_slow_deal() returns trigger language plpgsql as $$
    begin
      update game_sessions set started_at = now() - interval '8 seconds' where id = new.session_id;
      return new;
    end;
    $$;
    create trigger simulate_slow_deal before insert on game_answers
      for each row execute function simulate_slow_deal();
  `);
  try {
    const dealt = await dealEnglishGame();
    const { game } = await (await resumeGame(new Request(gameUrl))).json();
    expect(dealt.elapsedMs).toBeGreaterThanOrEqual(8_000);
    expect(game.sessionId).toBe(dealt.sessionId);
    expect(game.elapsedMs - dealt.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(game.elapsedMs - dealt.elapsedMs).toBeLessThan(1_000);
  } finally {
    await tw.db.execute(sql`drop trigger simulate_slow_deal on game_answers`);
  }
});
