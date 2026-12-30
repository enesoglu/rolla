// Imports the endpoints, which touch the database: the guard comes first.
import "./support/require-local-database";
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

// The game is dealt from questions this test owns (drafts), as in
// rate-limit-endpoints.test.ts: a real game running elsewhere never sees them.
const owned = vi.hoisted(() => ({
  questions: [] as { id: number; letter: string; clue: string }[],
}));
vi.mock("../lib/questions", () => ({
  pickOneQuestionPerLetter: () => [...owned.questions],
}));

// The live mode row is shared with every other test file and the local app,
// so the mode is set per test here; lib/site-mode.test.ts covers the storage.
const mode = vi.hoisted(() => ({ current: "open" as "open" | "login" | "closed" }));
vi.mock("../lib/site-mode", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/site-mode")>();
  return {
    ...real,
    getSiteMode: vi.fn(async () => ({
      mode: mode.current, source: "db", changedAt: null, changedBy: null, reason: null,
    })),
    tripFuse: vi.fn(async () => {
      if (mode.current !== "open") return false;
      mode.current = "login";
      return true;
    }),
  };
});
const fuse = vi.hoisted(() => ({
  now: Date.UTC(2026, 11, 14, 12, 0, 5),
  current: null as { reserve: () => { ok: true; release: () => void } | { ok: false } } | null,
  reset: () => {},
}));
vi.mock("../lib/guest-fuse", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/guest-fuse")>();
  fuse.reset = () => {
    fuse.current = real.createGuestFuse(() => fuse.now);
  };
  fuse.reset();
  return {
    ...real,
    guestFuse: {
      reserve: () => fuse.current!.reserve(),
      record: () => !fuse.current!.reserve().ok,
    },
  };
});

import { POST as answerRoute } from "../app/api/answer/route";
import { GET as runningGame, POST as startGame } from "../app/api/game/route";
import { POST as finishRoute } from "../app/api/game/finish/route";
import { POST as reportRoute } from "../app/api/report/route";
import { GET as reviewGet, POST as reviewPost } from "../app/api/review/route";
import { auth } from "../auth";
import { gameSessions } from "../db/schema";
import { db } from "../lib/db";
import { GUEST_COOKIE } from "../lib/guest";
import { GUEST_GAMES_PER_MINUTE_FUSE, guestFuse } from "../lib/guest-fuse";
import { tripFuse } from "../lib/site-mode";
import { cleanupFixtures, createQuestion, createUser, trackSession, warmPool } from "./support/db-fixtures";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeAll(warmPool);
beforeEach(async () => {
  authMock.mockReset();
  authMock.mockResolvedValue(null);
  mode.current = "open";
  fuse.reset();
  vi.mocked(tripFuse).mockClear();
  owned.questions = [{ id: await createQuestion("z"), letter: "z", clue: "test clue" }];
});
afterEach(async () => {
  await cleanupFixtures();
  owned.questions = [];
});

/** Each test plays from its own IP, so guest limits never leak between tests. */
let ip = "";
beforeEach(() => {
  ip = `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID()}`;
});

function post(url: string, body: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { "x-rolla-client-ip": ip };
  if (cookie) headers.cookie = cookie;
  return new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
}

function guestCookieFrom(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(new RegExp(`${GUEST_COOKIE}=([^;]+)`));
  expect(match, "set-cookie carries the guest key").not.toBeNull();
  return `${GUEST_COOKIE}=${match![1]}`;
}

async function guestStarts(cookie?: string) {
  const response = await startGame(post("http://localhost/api/game", {}, cookie));
  const body = await response.json();
  if (response.status === 200) trackSession(body.sessionId);
  return { response, body };
}

async function resume(cookie?: string, locale = "tr") {
  const headers: Record<string, string> = { "x-rolla-client-ip": ip };
  if (cookie) headers.cookie = cookie;
  const response = await runningGame(
    new Request(`http://localhost/api/game?locale=${locale}`, { headers }),
  );
  return { response, body: await response.json() };
}

describe("resuming a running game", () => {
  it("gives the owner the same game back; the clock is the server's and keeps running", async () => {
    const { response, body } = await guestStarts();
    const cookie = guestCookieFrom(response);
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '100 seconds'` })
      .where(eq(gameSessions.id, body.sessionId));

    const again = await resume(cookie);
    expect(again.response.headers.get("cache-control")).toBe("no-store");
    expect(again.body.game).toMatchObject({
      sessionId: body.sessionId,
      lastLetter: null,
      questions: [{ letter: "z", clue: "test ipucu", outcome: "unanswered" }],
    });
    expect(again.body.game.elapsedMs).toBeGreaterThanOrEqual(100_000);
    expect(again.body.game.elapsedMs).toBeLessThan(130_000);
    // The answer must never leave the server before the game ends.
    expect(Object.keys(again.body.game.questions[0]).sort()).toEqual([
      "clue", "letter", "outcome", "questionId",
    ]);
  });

  it("brings back what was answered and the last letter", async () => {
    const { response, body } = await guestStarts();
    const cookie = guestCookieFrom(response);
    const questionId = body.questions[0].questionId;
    await answerRoute(
      post("http://localhost/api/answer", { sessionId: body.sessionId, questionId, answer: "" }, cookie),
    );
    const { game } = (await resume(cookie)).body;
    expect(game.lastLetter).toBe("z");
    expect(game.questions[0].outcome).toBe("passed");
  });

  it("gives nothing to another guest, without a cookie, or in the other locale", async () => {
    const mine = guestCookieFrom((await guestStarts()).response);
    const other = `${GUEST_COOKIE}=${"B".repeat(43)}`;
    expect((await resume(other)).body).toEqual({ game: null });
    expect((await resume()).body).toEqual({ game: null });
    expect((await resume(mine, "en")).body).toEqual({ game: null });
    expect((await resume(mine, "xx")).response.status).toBe(400);
  });

  it("gives nothing once the game is finished or its time is up", async () => {
    const first = await guestStarts();
    const cookie = guestCookieFrom(first.response);
    await finishRoute(
      post("http://localhost/api/game/finish", { sessionId: first.body.sessionId }, cookie),
    );
    expect((await resume(cookie)).body).toEqual({ game: null });

    const second = await guestStarts(cookie);
    await db
      .update(gameSessions)
      .set({ startedAt: sql`now() - interval '301 seconds'` })
      .where(eq(gameSessions.id, second.body.sessionId));
    expect((await resume(cookie)).body).toEqual({ game: null });
  });

  it("keeps a member's game away from guests", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const { body } = await guestStarts();
    expect((await resume()).body.game.sessionId).toBe(body.sessionId);
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    expect((await resume()).body).toEqual({ game: null });
  });
});

describe("open mode: guests", () => {
  it("start, answer and finish a game with the cookie they were given", async () => {
    const { response, body } = await guestStarts();
    expect(response.status).toBe(200);
    const cookie = guestCookieFrom(response);
    const { sessionId } = body;
    const questionId = body.questions[0].questionId;

    const answer = await answerRoute(
      post("http://localhost/api/answer", { sessionId, questionId, answer: "x" }, cookie),
    );
    expect(answer.status).toBe(200);

    const finish = await finishRoute(post("http://localhost/api/game/finish", { sessionId }, cookie));
    expect(finish.status).toBe(200);
    expect((await finish.json()).answerKey).toHaveLength(1);
  });

  it("keep their key on the next game instead of getting a new one", async () => {
    const first = await guestStarts();
    const cookie = guestCookieFrom(first.response);
    const second = await guestStarts(cookie);
    expect(second.response.status).toBe(200);
    expect(second.response.headers.get("set-cookie")).toBeNull();
  });

  it("get a fresh key when their cookie is malformed", async () => {
    const { response } = await guestStarts(`${GUEST_COOKIE}=nope`);
    expect(response.status).toBe(200);
    guestCookieFrom(response);
  });

  it("cannot touch another guest's game", async () => {
    const a = await guestStarts();
    const b = await guestStarts();
    const cookieB = guestCookieFrom(b.response);
    const { sessionId } = a.body;
    const questionId = a.body.questions[0].questionId;

    const answer = await answerRoute(
      post("http://localhost/api/answer", { sessionId, questionId, answer: "x" }, cookieB),
    );
    expect(answer.status).toBe(403);
    const finish = await finishRoute(post("http://localhost/api/game/finish", { sessionId }, cookieB));
    expect(finish.status).toBe(403);
  });

  it("without a cookie cannot answer", async () => {
    const answer = await answerRoute(
      post("http://localhost/api/answer", { sessionId: 1, questionId: 1, answer: "x" }),
    );
    expect(answer.status).toBe(401);
  });

  it("cannot report or review", async () => {
    const report = await reportRoute(
      post("http://localhost/api/report", { sessionId: 1, questionId: 1, type: "bad_clue" }),
    );
    expect(report.status).toBe(401);
    expect((await reviewGet()).status).toBe(401);
  });

  function fillGuestFuse(count = GUEST_GAMES_PER_MINUTE_FUSE): void {
    for (let i = 0; i < count; i++) {
      expect(guestFuse.reserve().ok).toBe(true);
    }
  }

  it("flip the site to login when the fuse blows, and are turned away", async () => {
    fillGuestFuse();
    const { response } = await guestStarts();
    expect(response.status).toBe(401);
    expect(vi.mocked(tripFuse)).toHaveBeenCalledTimes(1);
    expect(mode.current).toBe("login");
  });

  it("cannot trip the fuse with an invalid or unplayable start request at the cutoff", async () => {
    fillGuestFuse();

    const badLocale = await startGame(post("http://localhost/api/game", { locale: "xx" }));
    expect(badLocale.status).toBe(400);

    const badJson = await startGame(
      new Request("http://localhost/api/game", {
        method: "POST",
        headers: { "x-rolla-client-ip": ip },
        body: "{locale:",
      }),
    );
    expect(badJson.status).toBe(400);

    owned.questions = [];
    const emptyPool = await startGame(post("http://localhost/api/game", {}));
    expect(emptyPool.status).toBe(503);

    expect(vi.mocked(tripFuse)).not.toHaveBeenCalled();
    expect(mode.current).toBe("open");
  });

  it("releases the fuse slot when game creation fails", async () => {
    fillGuestFuse(GUEST_GAMES_PER_MINUTE_FUSE - 1);
    const validQuestions = [...owned.questions];
    owned.questions = [{ id: 2_147_483_647, letter: "z", clue: "missing" }];

    await expect(startGame(post("http://localhost/api/game", {}))).rejects.toThrow();

    owned.questions = validQuestions;
    const { response } = await guestStarts();
    expect(response.status).toBe(200);
    expect(vi.mocked(tripFuse)).not.toHaveBeenCalled();
    expect(mode.current).toBe("open");
  });
});

describe("signed-in players", () => {
  it("are treated as themselves even with a guest cookie", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId } });
    const first = await guestStarts();
    const { response, body } = await guestStarts(`${GUEST_COOKIE}=${"A".repeat(43)}`);
    expect(first.response.status).toBe(200);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const [row] = await db
      .select({ userId: gameSessions.userId, guestKeyHash: gameSessions.guestKeyHash })
      .from(gameSessions)
      .where(eq(gameSessions.id, body.sessionId));
    expect(row).toEqual({ userId, guestKeyHash: null });
  });

  it("who are plain members cannot use the review queue", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    expect((await reviewGet()).status).toBe(403);
    const response = await reviewPost(
      post("http://localhost/api/review", { questionId: 1, verdict: "sound" }),
    );
    expect(response.status).toBe(403);
  });
});

describe("login mode", () => {
  it("turns guests away", async () => {
    mode.current = "login";
    const { response } = await guestStarts();
    expect(response.status).toBe(401);
  });
});

describe("closed mode", () => {
  it("answers 503 to players", async () => {
    mode.current = "closed";
    authMock.mockResolvedValue({ user: { id: await createUser() } });
    const { response, body } = await guestStarts();
    expect(response.status).toBe(503);
    expect(body).toEqual({ error: "Site under maintenance" });
  });

  it("lets an admin play", async () => {
    mode.current = "closed";
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "admin" } });
    const { response } = await guestStarts();
    expect(response.status).toBe(200);
  });
});
