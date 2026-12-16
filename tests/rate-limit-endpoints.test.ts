// Imports the route handlers themselves, which touch the DB: the guard must
// come BEFORE the first DB-touching import (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

// Questions for game-starting tests are test-owned DRAFTS: they never enter the
// active pool, so a concurrent real game or another test file cannot draw them
// (which would block cleanup via game_answers FKs). Because the real selector
// only sees active questions, it is mocked here to deal from `owned`; everything
// outside selection (session creation, answering, finishing) is real. When
// `owned` is empty, no questions are dealt.
const owned = vi.hoisted(() => ({
  questions: [] as { id: number; letter: string; clue: string }[],
}));
vi.mock("../lib/questions", () => ({
  pickOneQuestionPerLetter: () => [...owned.questions],
}));

import { POST as answerRoute } from "../app/api/answer/route";
import { POST as startGame } from "../app/api/game/route";
import { POST as finishRoute } from "../app/api/game/finish/route";
import { POST as reportRoute } from "../app/api/report/route";
import { POST as reviewRoute } from "../app/api/review/route";
import { POST as addAnswerRoute } from "../app/api/moderation/reports/[id]/add-answer/route";
import { POST as pullRoute } from "../app/api/moderation/reports/[id]/pull/route";
import { POST as rejectRoute } from "../app/api/moderation/reports/[id]/reject/route";
import { POST as revokeMemberRoute } from "../app/api/moderation/members/[id]/revoke/route";
import { POST as siteModeRoute } from "../app/api/moderation/site-mode/route";
import { auth } from "../auth";
import { TURKISH_ALPHABET } from "../lib/alphabet";
import { acceptedAnswers, gameAnswers, gameSessions, questionReports, questionReviews, questions, users } from "../db/schema";
import { db } from "../lib/db";
import { rateLimiter, RATE_LIMITS_PER_MINUTE, type RateLimitAction } from "../lib/rate-limit";
import { MAX_BODY_BYTES } from "../lib/read-json-body";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createSession,
  createUser,
  RIGHT,
  trackSession,
  warmPool,
} from "./support/db-fixtures";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

/**
 * Tests rate limits directly through the route handlers: each test gets a fresh
 * user (clean bucket) and freezes Date (so the test window never rolls over and
 * 429s are deterministic) — the DB driver and real timers stay unmocked (see
 * support/db-fixtures.ts skewAppClock).
 */
const FROZEN_NOW = new Date("2026-12-12T10:30:15.000Z");
/** Frozen clock is at second 15 of the window: every 429 must report "45". */
const FROZEN_RETRY_AFTER = "45";

beforeAll(warmPool);
beforeEach(() => {
  authMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FROZEN_NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  // Must await: if cleanup races with the next test's setup, it could delete
  // the rows just created (the fixture registry is module-scoped).
  await cleanupFixtures();
  owned.questions = [];
});

/** Test-owned question for game-starting tests: stays draft, dealt via the mock selector. */
async function dealQuestion(letter: string): Promise<void> {
  owned.questions.push({ id: await createQuestion(letter), letter, clue: "test clue" });
}

type ModerationHandler = (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;

/** POST with raw body: `undefined` when omitted. */
function requestWith(url: string, raw: string | undefined): Request {
  const init: RequestInit = { method: "POST" };
  if (raw !== undefined) init.body = raw;
  return new Request(url, init);
}

type Endpoint = {
  /** Route folder under app/api; checked against the coverage test. */
  folder: string;
  name: string;
  action: RateLimitAction;
  /** Calls the endpoint; moderation defaults to a non-existent report id. */
  call: (raw: string | undefined) => Promise<Response>;
  /** Signs in the caller for this endpoint: player or moderator. */
  signIn: (userId: string) => void;
};

const asPlayer = (userId: string) => authMock.mockResolvedValue({ user: { id: userId } });

function playerEndpoint(
  name: string,
  folder: string,
  action: RateLimitAction,
  url: string,
  handler: (request: Request) => Promise<Response>,
): Endpoint {
  return {
    name,
    folder,
    action,
    call: (raw) => handler(requestWith(url, raw)),
    signIn: asPlayer,
  };
}

/** Helper to call a moderation route with a specific report id. */
function moderationCall(handler: ModerationHandler, action: string, id: string) {
  return (raw: string | undefined) =>
    handler(requestWith(`http://localhost/api/moderation/reports/${id}/${action}`, raw), {
      params: Promise.resolve({ id }),
    });
}

function moderationEndpoint(
  name: string,
  action: string,
  handler: ModerationHandler,
  id = "999999999",
): Endpoint {
  return {
    name,
    folder: `moderation/reports/[id]/${action}`,
    action: "moderation",
    call: moderationCall(handler, action, id),
    signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } }),
  };
}

/** The three moderation endpoints — rotated through in role, quota, and no-write tests. */
const rejectEndpoint = moderationEndpoint("reject", "reject", rejectRoute);
const pullEndpoint = moderationEndpoint("pull", "pull", pullRoute);
const addAnswerEndpoint = moderationEndpoint("add-answer", "add-answer", addAnswerRoute);
const MODERATION: Endpoint[] = [rejectEndpoint, pullEndpoint, addAnswerEndpoint];

const revokeMemberEndpoint: Endpoint = {
  name: "member-revoke",
  folder: "moderation/members/[id]/revoke",
  action: "admin-members",
  call: (raw) =>
    revokeMemberRoute(
      requestWith("http://localhost/api/moderation/members/missing-member/revoke", raw),
      { params: Promise.resolve({ id: "missing-member" }) },
    ),
  signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "admin" } }),
};

const siteModeEndpoint: Endpoint = {
  name: "site-mode",
  folder: "moderation/site-mode",
  action: "site-mode",
  // Bodies sent by the shared tests are never a valid mode, so the live row is never written.
  call: (raw) => siteModeRoute(requestWith("http://localhost/api/moderation/site-mode", raw)),
  signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "admin" } }),
};

/** Every rate-limited endpoint (excluding auth) — verified by the coverage test. */
const ENDPOINTS: Endpoint[] = [
  playerEndpoint("game", "game", "game-start", "http://localhost/api/game", startGame),
  playerEndpoint("answer", "answer", "answer", "http://localhost/api/answer", answerRoute),
  playerEndpoint("finish", "game/finish", "finish", "http://localhost/api/game/finish", finishRoute),
  playerEndpoint("report", "report", "report", "http://localhost/api/report", reportRoute),
  {
    // Clue review is moderator-only: the requester signs in as a moderator.
    ...playerEndpoint("review", "review", "review", "http://localhost/api/review", reviewRoute),
    signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } }),
  },
  ...MODERATION,
  revokeMemberEndpoint,
  siteModeEndpoint,
];

/** Malformed JSON: body parsing returns 400 before anything else runs. */
const NOT_JSON = "{locale:";

/** Snapshot of rows that a 429 moderation call must leave untouched. */
async function moderationStateOf(reportId: number, questionId: number) {
  const [report] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
  const [question] = await db.select().from(questions).where(eq(questions.id, questionId));
  const answers = await db
    .select({ id: acceptedAnswers.id })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, questionId));
  return {
    reportStatus: report.status,
    resolvedBy: report.resolvedByUserId,
    questionStatus: question.status,
    answerCount: answers.length,
  };
}

describe("order: auth (401), role (403), rate limit (429), body (400/413)", () => {
  it("unauthenticated requests return 401 and leave no trace in the limiter", async () => {
    authMock.mockResolvedValue(null);
    const before = rateLimiter.size;

    for (const endpoint of ENDPOINTS) {
      for (let i = 0; i < 3; i++) {
        expect((await endpoint.call(NOT_JSON)).status, `${endpoint.name} ${i}`).toBe(401);
      }
    }

    expect(rateLimiter.size).toBe(before);
  });

  it.each(MODERATION)(
    "$name: insufficient role returns 403 and never touches the rate limit (no 429 even after 70 requests)",
    async (endpoint) => {
      const userId = await createUser();
      authMock.mockResolvedValue({ user: { id: userId, role: "user" } });
      const before = rateLimiter.size;

      for (let i = 0; i < 70; i++) {
        expect((await endpoint.call("{}")).status, `request ${i}`).toBe(403);
      }

      expect(rateLimiter.size).toBe(before);
    },
  );

  it.each(["user", "moderator"] as const)(
    "member-revoke: %s role receives 403 and never touches the rate limit",
    async (role) => {
      const userId = await createUser();
      authMock.mockResolvedValue({ user: { id: userId, role } });
      const before = rateLimiter.size;

      for (let i = 0; i < 40; i++) {
        expect((await revokeMemberEndpoint.call("{}")).status, `request ${i}`).toBe(403);
      }

      expect(rateLimiter.size).toBe(before);
    },
  );

  it.each(ENDPOINTS)(
    "$name: body error returns 400 until limit is reached, next request returns 429",
    async (endpoint) => {
      const userId = await createUser();
      endpoint.signIn(userId);
      const limit = RATE_LIMITS_PER_MINUTE[endpoint.action];

      // Malformed requests also burn quota: limit is checked BEFORE body
      // parsing so a broken client cannot flood for free.
      for (let i = 0; i < limit; i++) {
        expect((await endpoint.call(NOT_JSON)).status, `request ${i}`).toBe(400);
      }

      expect((await endpoint.call("{}")).status).toBe(429);
    },
  );

  it("moderation bucket is shared across all three routes: 60 mixed requests fill it", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });

    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.moderation; i++) {
      expect((await MODERATION[i % MODERATION.length].call(NOT_JSON)).status, `request ${i}`).toBe(400);
    }

    for (const route of MODERATION) {
      expect((await route.call("{}")).status, route.name).toBe(429);
    }
  });

  it("429 carries Retry-After in seconds and body tells when to retry", async () => {
    const userId = await createUser();
    asPlayer(userId);
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      await startGame(requestWith("http://localhost/api/game", NOT_JSON));
    }

    const response = await startGame(requestWith("http://localhost/api/game", undefined));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe(FROZEN_RETRY_AFTER);
    expect(await response.json()).toEqual({
      error: `Too many requests; try again in ${FROZEN_RETRY_AFTER} seconds.`,
    });
  });
});

describe("429 writes nothing to the database", () => {
  it("game: 11th start creates no session row", async () => {
    const userId = await createUser();
    asPlayer(userId);
    // Playable question exists: without the limit this request would insert a session.
    await dealQuestion("z");
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      await startGame(requestWith("http://localhost/api/game", NOT_JSON));
    }

    const response = await startGame(requestWith("http://localhost/api/game", undefined));

    expect(response.status).toBe(429);
    const sessions = await db.select().from(gameSessions).where(eq(gameSessions.userId, userId));
    expect(sessions).toHaveLength(0);
  });

  it("answer: after limit, a valid answer leaves the row untouched", async () => {
    const userId = await createUser();
    asPlayer(userId);
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.answer; i++) {
      await answerRoute(requestWith("http://localhost/api/answer", NOT_JSON));
    }

    const response = await answerRoute(
      requestWith("http://localhost/api/answer", JSON.stringify({ sessionId, questionId, answer: RIGHT })),
    );

    expect(response.status).toBe(429);
    const [row] = await db.select().from(gameAnswers).where(eq(gameAnswers.sessionId, sessionId));
    expect(row.outcome).toBe("unanswered");
    expect(row.submittedAnswer).toBeNull();
  });

  it("finish: after limit, session remains open", async () => {
    const userId = await createUser();
    asPlayer(userId);
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.finish; i++) {
      await finishRoute(requestWith("http://localhost/api/game/finish", NOT_JSON));
    }

    const response = await finishRoute(
      requestWith("http://localhost/api/game/finish", JSON.stringify({ sessionId })),
    );

    expect(response.status).toBe(429);
    const [session] = await db.select().from(gameSessions).where(eq(gameSessions.id, sessionId));
    expect(session.endedAt).toBeNull();
  });

  it("report: after limit, no report row is inserted", async () => {
    const userId = await createUser();
    asPlayer(userId);
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.report; i++) {
      await reportRoute(requestWith("http://localhost/api/report", NOT_JSON));
    }

    const response = await reportRoute(
      requestWith(
        "http://localhost/api/report",
        JSON.stringify({ sessionId, questionId, type: "bad_clue" }),
      ),
    );

    expect(response.status).toBe(429);
    const reports = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.questionId, questionId));
    expect(reports).toHaveLength(0);
  });

  it("review: after limit, even a valid verdict writes nothing", async () => {
    const userId = await createUser();
    // Clue review is moderator-only.
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
    // Leave every gate open: active question, own finished session.
    const questionId = await createQuestion("z", { status: "active" });
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    await db.update(gameSessions).set({ endedAt: new Date() }).where(eq(gameSessions.id, sessionId));
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.review; i++) {
      await reviewRoute(requestWith("http://localhost/api/review", NOT_JSON));
    }

    const response = await reviewRoute(
      requestWith("http://localhost/api/review", JSON.stringify({ questionId, verdict: "sound" })),
    );

    expect(response.status).toBe(429);
    const reviews = await db
      .select()
      .from(questionReviews)
      .where(eq(questionReviews.questionId, questionId));
    expect(reviews).toHaveLength(0);
  });

  it.each([
    {
      name: "reject",
      action: "reject",
      handler: rejectRoute,
      good: "{}",
    },
    {
      name: "pull",
      action: "pull",
      handler: pullRoute,
      good: JSON.stringify({ status: "quarantined" }),
    },
    {
      name: "add-answer",
      action: "add-answer",
      handler: addAnswerRoute,
      good: JSON.stringify({ source: "typed" }),
    },
  ] as { name: string; action: string; handler: ModerationHandler; good: string }[])(
    "$name: after limit, even a VALID request writes nothing",
    async (route) => {
      const userId = await createUser();
      authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
      const questionId = await createQuestion("z");
      const { reportId } = await createReport({
        questionId,
        type: "bad_clue",
        userTypedAnswer: "zeytinyağı",
      });
      const before = await moderationStateOf(reportId, questionId);

      // Fill quota across all three routes with malformed bodies — fillers write
      // nothing: 400 comes from body parsing, never reaching the action.
      const fillers = [
        moderationCall(rejectRoute, "reject", "999999999"),
        moderationCall(pullRoute, "pull", "999999999"),
        moderationCall(addAnswerRoute, "add-answer", "999999999"),
      ];
      for (let i = 0; i < RATE_LIMITS_PER_MINUTE.moderation; i++) {
        expect((await fillers[i % fillers.length](NOT_JSON)).status, `request ${i}`).toBe(400);
      }

      // Valid body, real report: 429 never executes it — report stays pending,
      // question is not pulled, answer is not added.
      const response = await moderationCall(route.handler, route.action, String(reportId))(
        route.good,
      );

      expect(response.status).toBe(429);
      expect(await moderationStateOf(reportId, questionId)).toEqual(before);
    },
  );

  it("member-revoke: after limit, a valid revoke request writes nothing", async () => {
    const adminId = await createUser();
    await db.update(users).set({ role: "admin" }).where(eq(users.id, adminId));
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    const targetId = await createUser();
    const questionId = await createQuestion("z");
    const { reportId } = await createReport({
      questionId,
      userId: targetId,
      type: "bad_clue",
    });

    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["admin-members"]; i++) {
      expect((await revokeMemberEndpoint.call(NOT_JSON)).status, `request ${i}`).toBe(400);
    }

    const response = await revokeMemberRoute(
      requestWith(`http://localhost/api/moderation/members/${targetId}/revoke`, "{}"),
      { params: Promise.resolve({ id: targetId }) },
    );

    expect(response.status).toBe(429);
    const [targetAfter] = await db.select().from(users).where(eq(users.id, targetId));
    expect(targetAfter.contributionsRevokedAt).toBeNull();
    const [reportAfter] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, reportId));
    expect(reportAfter.status).toBe("pending");
  });
});

describe("body gates — across every endpoint that reads a body", () => {
  it.each(ENDPOINTS)("$name: valid non-object JSON returns 400, never 500", async (endpoint) => {
    const userId = await createUser();
    endpoint.signIn(userId);

    for (const raw of ["null", "7", "[]", '"text"', "true"]) {
      expect((await endpoint.call(raw)).status, raw).toBe(400);
    }
  });

  it.each(ENDPOINTS)("$name: body over 10 KB returns 413 without parsing", async (endpoint) => {
    const userId = await createUser();
    endpoint.signIn(userId);

    expect((await endpoint.call("x".repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
  });

  it("moderation trio validates URL id before body: even an oversize body gets 400 first", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
    const oversize = "x".repeat(MAX_BODY_BYTES + 1);

    const calls = [
      moderationCall(rejectRoute, "reject", "abc"),
      moderationCall(pullRoute, "pull", "abc"),
      moderationCall(addAnswerRoute, "add-answer", "abc"),
    ];

    for (const call of calls) {
      expect((await call(oversize)).status).toBe(400);
    }
  });

  it("streamed large body without Content-Length also returns 413 (answer)", async () => {
    const userId = await createUser();
    asPlayer(userId);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(MAX_BODY_BYTES + 1)));
      },
    });
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();

    expect((await answerRoute(request)).status).toBe(413);
  });
});

describe("body IDs — positive integers within Postgres integer range", () => {
  it.each([0, -1, 1.5, 2_147_483_648, "3", null])(
    "answer: invalid id (%p) returns 400",
    async (bad) => {
      const userId = await createUser();
      asPlayer(userId);

      const response = await answerRoute(
        requestWith(
          "http://localhost/api/answer",
          JSON.stringify({ sessionId: bad, questionId: bad, answer: "x" }),
        ),
      );

      expect(response.status).toBe(400);
    },
  );

  it.each([
    ["bad sessionId, valid questionId", { sessionId: 1.5, questionId: 7 }],
    ["valid sessionId, bad questionId", { sessionId: 7, questionId: 1.5 }],
  ])("answer: %s -> 400", async (_label, ids) => {
    const userId = await createUser();
    asPlayer(userId);

    const response = await answerRoute(
      requestWith("http://localhost/api/answer", JSON.stringify({ ...ids, answer: "x" })),
    );

    expect(response.status).toBe(400);
  });

  it("answer: in-range id proceeds normally — missing row returns 404", async () => {
    const userId = await createUser();
    asPlayer(userId);

    const response = await answerRoute(
      requestWith(
        "http://localhost/api/answer",
        JSON.stringify({ sessionId: 2_147_483_647, questionId: 1, answer: "x" }),
      ),
    );

    expect(response.status).toBe(404);
  });

  it.each([0, -1, 1.5, 2_147_483_648, "3", null])(
    "finish: invalid sessionId (%p) returns 400",
    async (bad) => {
      const userId = await createUser();
      asPlayer(userId);

      const response = await finishRoute(
        requestWith("http://localhost/api/game/finish", JSON.stringify({ sessionId: bad })),
      );

      expect(response.status).toBe(400);
    },
  );

  it.each([0, -1, 1.5, 2_147_483_648, "3", null])(
    "report: invalid id (%p) returns 400",
    async (bad) => {
      const userId = await createUser();
      asPlayer(userId);

      const response = await reportRoute(
        requestWith(
          "http://localhost/api/report",
          JSON.stringify({ sessionId: bad, questionId: bad, type: "bad_clue" }),
        ),
      );

      expect(response.status).toBe(400);
    },
  );

  it.each([
    ["bad sessionId, valid questionId", { sessionId: 1.5, questionId: 7 }],
    ["valid sessionId, bad questionId", { sessionId: 7, questionId: 1.5 }],
  ])("report: %s -> 400", async (_label, ids) => {
    const userId = await createUser();
    asPlayer(userId);

    const response = await reportRoute(
      requestWith(
        "http://localhost/api/report",
        JSON.stringify({ ...ids, type: "bad_clue" }),
      ),
    );

    expect(response.status).toBe(400);
  });
});

describe("submitted answer length (answer)", () => {
  async function answerOnce(answer: unknown) {
    const userId = await createUser();
    asPlayer(userId);
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    return answerRoute(
      requestWith(
        "http://localhost/api/answer",
        JSON.stringify({ sessionId, questionId, answer }),
      ),
    );
  }

  it("100 characters pass; 101 characters are rejected with 400", async () => {
    expect((await answerOnce("x".repeat(100))).status).toBe(200);
    expect((await answerOnce("x".repeat(101))).status).toBe(400);
  });

  it("counts 100 code points, not 100 UTF-16 units: 100 emoji pass", async () => {
    expect((await answerOnce("🧿".repeat(100))).status).toBe(200);
  });

  it("non-string answer returns 400 (numbers never reach recordAnswer)", async () => {
    expect((await answerOnce(7)).status).toBe(400);
  });
});

describe("full 26-letter game, single minute, fast pace", () => {
  it("single session: start, answer 26 letters, finish — no request gets 429", async () => {
    const userId = await createUser();
    asPlayer(userId);

    for (const letter of TURKISH_ALPHABET) await dealQuestion(letter);
    const ownIds = new Set(owned.questions.map((q) => q.id));

    // 1) Start.
    const startResponse = await startGame(requestWith("http://localhost/api/game", undefined));
    expect(startResponse.status).toBe(200);
    const started = await startResponse.json();
    trackSession(started.sessionId);

    const dealt = started.questions as { questionId: number; letter: string }[];
    expect(dealt).toHaveLength(26);
    // All dealt questions are our own fixture rows.
    for (const question of dealt) {
      expect(ownIds.has(question.questionId), `letter ${question.letter}`).toBe(true);
    }
    expect(dealt.map((q) => q.letter).sort()).toEqual([...TURKISH_ALPHABET].sort());

    // 2) Answer all 26 letters in the SAME session.
    for (const question of dealt) {
      const response = await answerRoute(
        requestWith(
          "http://localhost/api/answer",
          JSON.stringify({
            sessionId: started.sessionId,
            questionId: question.questionId,
            answer: RIGHT,
          }),
        ),
      );
      expect(response.status, `letter ${question.letter}`).toBe(200);
      expect(await response.json()).toEqual({ outcome: "correct" });
    }

    // 3) Finish the SAME session.
    const finishResponse = await finishRoute(
      requestWith(
        "http://localhost/api/game/finish",
        JSON.stringify({ sessionId: started.sessionId }),
      ),
    );

    expect(finishResponse.status).toBe(200);
    const result = await finishResponse.json();
    expect(result.correctCount).toBe(26);
    expect(result.answerKey).toHaveLength(26);
  });
});

describe("coverage", () => {
  /** Every folder under app/api that contains a route.ts, excluding auth. */
  function routeFoldersUnder(root: string): string[] {
    const out: string[] = [];
    const walk = (dir: string, prefix: string) => {
      for (const entry of readdirSync(dir)) {
        if (prefix === "" && entry === "auth") continue;
        const full = join(dir, entry);
        if (!statSync(full).isDirectory()) continue;
        const path = prefix ? `${prefix}/${entry}` : entry;
        if (existsSync(join(full, "route.ts"))) out.push(path);
        walk(full, path);
      }
    };
    walk(root, "");
    return out;
  }

  it("every non-auth route is in this file's matrix", () => {
    expect(routeFoldersUnder("app/api").sort()).toEqual(ENDPOINTS.map((e) => e.folder).sort());
  });
});
