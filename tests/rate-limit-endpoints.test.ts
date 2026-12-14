// Uç noktaların kendisini import eder, onlar veritabanına dokunur: koruma ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

// Oyun kuran testlerin soruları testin kendisine ait ve TASLAK: havuza hiç
// girmezler, eşzamanlı başlayan gerçek bir oyun ya da başka bir test dosyası
// onları çekemez (çekse game_answers FK'sı temizliği bloklardı). Gerçek seçici
// yalnız aktif havuzu gördüğü için burada, havuza bakmadan `owned`daki soruları
// veren bir sahteyle değişir; seçim dışı her şey (kurma, cevaplama, bitirme)
// gerçektir. `owned` boşken hiç soru seçilmez.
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
import { POST as addAnswerRoute } from "../app/api/moderasyon/reports/[id]/add-answer/route";
import { POST as pullRoute } from "../app/api/moderasyon/reports/[id]/pull/route";
import { POST as rejectRoute } from "../app/api/moderasyon/reports/[id]/reject/route";
import { POST as revokeMemberRoute } from "../app/api/moderasyon/members/[id]/revoke/route";
import { POST as siteModeRoute } from "../app/api/moderasyon/site-mode/route";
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
 * Hız limitlerini uç noktalarda olduğu gibi dener: her test yeni bir kullanıcı
 * (temiz kova) alır, Date dondurulur (test dakikası asla yuvarlanmaz, 429'lar
 * kesin) — DB sürücüsü ve gerçek zamanlayıcılar sahte değildir (bkz.
 * support/db-fixtures.ts skewAppClock).
 */
const FROZEN_NOW = new Date("2026-12-12T10:30:15.000Z");
/** Donmuş saat pencerenin 15. saniyesidir: her 429 "45" demek zorundadır. */
const FROZEN_RETRY_AFTER = "45";

beforeAll(warmPool);
beforeEach(() => {
  authMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FROZEN_NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  // Await şart: temizlik sıradaki testin kurulumıyla yarışırsa, az önce
  // kurulan satırları silebilir (kayıt defteri modül seviyesinde).
  await cleanupFixtures();
  owned.questions = [];
});

/** Oyun kuran testin kendi sorusu: taslak kalır, yalnız sahte seçici verir. */
async function dealQuestion(letter: string): Promise<void> {
  owned.questions.push({ id: await createQuestion(letter), letter, clue: "test ipucu" });
}

type ModerationHandler = (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;

/** Ham gövdeyle POST: gövde yoksa `undefined`. */
function requestWith(url: string, raw: string | undefined): Request {
  const init: RequestInit = { method: "POST" };
  if (raw !== undefined) init.body = raw;
  return new Request(url, init);
}

type Endpoint = {
  /** app/api altındaki route klasörü; kaplama testiyle karşılaştırılır. */
  folder: string;
  name: string;
  action: RateLimitAction;
  /** Uç noktayı çağırır; moderasyon için id varsayılan olarak var olmayan bir rapordur. */
  call: (raw: string | undefined) => Promise<Response>;
  /** Bu uç noktanın istekcisini oturtur: oyuncu ya da moderatör. */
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

/** Belirli bir rapor id'siyle bir moderasyon yolını çağıran kapı. */
function moderationCall(handler: ModerationHandler, action: string, id: string) {
  return (raw: string | undefined) =>
    handler(requestWith(`http://localhost/api/moderasyon/reports/${id}/${action}`, raw), {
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
    folder: `moderasyon/reports/[id]/${action}`,
    action: "moderation",
    call: moderationCall(handler, action, id),
    signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } }),
  };
}

/** Moderasyon üçlüsü — rol, kota ve yazmama testleri üçünde de döner. */
const rejectEndpoint = moderationEndpoint("reject", "reject", rejectRoute);
const pullEndpoint = moderationEndpoint("pull", "pull", pullRoute);
const addAnswerEndpoint = moderationEndpoint("add-answer", "add-answer", addAnswerRoute);
const MODERATION: Endpoint[] = [rejectEndpoint, pullEndpoint, addAnswerEndpoint];

const revokeMemberEndpoint: Endpoint = {
  name: "member-revoke",
  folder: "moderasyon/members/[id]/revoke",
  action: "admin-members",
  call: (raw) =>
    revokeMemberRoute(
      requestWith("http://localhost/api/moderasyon/members/missing-member/revoke", raw),
      { params: Promise.resolve({ id: "missing-member" }) },
    ),
  signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "admin" } }),
};

const siteModeEndpoint: Endpoint = {
  name: "site-mode",
  folder: "moderasyon/site-mode",
  action: "site-mode",
  // Bodies sent by the shared tests are never a valid mode, so the live row is never written.
  call: (raw) => siteModeRoute(requestWith("http://localhost/api/moderasyon/site-mode", raw)),
  signIn: (userId) => authMock.mockResolvedValue({ user: { id: userId, role: "admin" } }),
};

/** Hız limiti kapsamındaki her uç nokta (auth hariç) — kaplama testi bunu denetler. */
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

/** Bozuk JSON: gövde okuma 400'ü, başka hiçbir kat tetiklenmeden verir. */
const NOT_JSON = "{locale:";

/** Moderasyon eyleminin 429'da dokunmaması gerekenlerin fotoğrafı. */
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

describe("sıra: giriş (401), rol (403), limit (429), gövde (400/413)", () => {
  it("girişsiz istek 401 verir ve limiter'de hiçbir iz bırakmaz", async () => {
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
    "$name: rolü yetmeyen istek 403 verir, limite hiç uğramaz (70 istekte bile 429 yok)",
    async (endpoint) => {
      const userId = await createUser();
      authMock.mockResolvedValue({ user: { id: userId, role: "user" } });
      const before = rateLimiter.size;

      for (let i = 0; i < 70; i++) {
        expect((await endpoint.call("{}")).status, `istek ${i}`).toBe(403);
      }

      expect(rateLimiter.size).toBe(before);
    },
  );

  it.each(["user", "moderator"] as const)(
    "member-revoke: %s rolü 403 alır ve limite hiç uğramaz",
    async (role) => {
      const userId = await createUser();
      authMock.mockResolvedValue({ user: { id: userId, role } });
      const before = rateLimiter.size;

      for (let i = 0; i < 40; i++) {
        expect((await revokeMemberEndpoint.call("{}")).status, `istek ${i}`).toBe(403);
      }

      expect(rateLimiter.size).toBe(before);
    },
  );

  it.each(ENDPOINTS)(
    "$name: limit dolana dek gövde hatası 400, sonraki istek 429",
    async (endpoint) => {
      const userId = await createUser();
      endpoint.signIn(userId);
      const limit = RATE_LIMITS_PER_MINUTE[endpoint.action];

      // Bozuk gövdeli istekler de kotayı yakar: limit gövdeden ÖNCE diye
      // kontrol edilir, yoksa bozuk istemci bedava sel çeker.
      for (let i = 0; i < limit; i++) {
        expect((await endpoint.call(NOT_JSON)).status, `istek ${i}`).toBe(400);
      }

      expect((await endpoint.call("{}")).status).toBe(429);
    },
  );

  it("moderasyon kovası üç yol arasında paylaşılır: 60 istek hepsinden geliyor olsa dolar", async () => {
    const userId = await createUser();
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });

    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.moderation; i++) {
      expect((await MODERATION[i % MODERATION.length].call(NOT_JSON)).status, `istek ${i}`).toBe(400);
    }

    for (const route of MODERATION) {
      expect((await route.call("{}")).status, route.name).toBe(429);
    }
  });

  it("429 Retry-After'ı saniye olarak taşır ve gövdesi ne zaman deneceğini söyler", async () => {
    const userId = await createUser();
    asPlayer(userId);
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      await startGame(requestWith("http://localhost/api/game", NOT_JSON));
    }

    const response = await startGame(requestWith("http://localhost/api/game", undefined));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe(FROZEN_RETRY_AFTER);
    expect(await response.json()).toEqual({
      error: `Çok fazla istek; ${FROZEN_RETRY_AFTER} saniye sonra tekrar dene.`,
    });
  });
});

describe("429 veritabanına hiçbir şey yazmaz", () => {
  it("game: 11. başlatma hiçbir oturum satırı yazmaz", async () => {
    const userId = await createUser();
    asPlayer(userId);
    // Oynanabilir soru var: limit olmasa bu istek gerçekten oturum yazardı.
    await dealQuestion("z");
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      await startGame(requestWith("http://localhost/api/game", NOT_JSON));
    }

    const response = await startGame(requestWith("http://localhost/api/game", undefined));

    expect(response.status).toBe(429);
    const sessions = await db.select().from(gameSessions).where(eq(gameSessions.userId, userId));
    expect(sessions).toHaveLength(0);
  });

  it("answer: limit sonrası gerçek cevap satıra dokunmaz", async () => {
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

  it("finish: limit sonrası oturum açık kalır", async () => {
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

  it("report: limit sonrası hiçbir şikâyet satırı yazmaz", async () => {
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

  it("review: limit sonrası geçerli hüküm bile yazmaz", async () => {
    const userId = await createUser();
    // Clue review is moderator-only.
    authMock.mockResolvedValue({ user: { id: userId, role: "moderator" } });
    // Kapı tamamen açık olsun: yayında soru, bitmiş kendi oturumu.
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
    "$name: limit sonrası GEÇERLİ istek bile hiçbir şey yazmaz",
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

      // Kota üç yol dönüşümlü, bozuk gövdeyle doldurulur — dolduran istekler
      // yazmaz: 400 gövdeden gelir, eyleme hiç varılmaz.
      const fillers = [
        moderationCall(rejectRoute, "reject", "999999999"),
        moderationCall(pullRoute, "pull", "999999999"),
        moderationCall(addAnswerRoute, "add-answer", "999999999"),
      ];
      for (let i = 0; i < RATE_LIMITS_PER_MINUTE.moderation; i++) {
        expect((await fillers[i % fillers.length](NOT_JSON)).status, `istek ${i}`).toBe(400);
      }

      // Geçerli gövde, gerçek rapor: 429 onu hiç yürütmez — şikâyet bekler,
      // soru çekilmez, cevap eklenmez.
      const response = await moderationCall(route.handler, route.action, String(reportId))(
        route.good,
      );

      expect(response.status).toBe(429);
      expect(await moderationStateOf(reportId, questionId)).toEqual(before);
    },
  );

  it("member-revoke: limit sonrası geçerli geri alma isteği hiçbir şey yazmaz", async () => {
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
      expect((await revokeMemberEndpoint.call(NOT_JSON)).status, `istek ${i}`).toBe(400);
    }

    const response = await revokeMemberRoute(
      requestWith(`http://localhost/api/moderasyon/members/${targetId}/revoke`, "{}"),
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

describe("gövde kapıları — gövde okuyan her uç noktada", () => {
  it.each(ENDPOINTS)("$name: geçerli JSON ama nesne değilse 400, asla 500 değil", async (endpoint) => {
    const userId = await createUser();
    endpoint.signIn(userId);

    for (const raw of ["null", "7", "[]", '"metin"', "true"]) {
      expect((await endpoint.call(raw)).status, raw).toBe(400);
    }
  });

  it.each(ENDPOINTS)("$name: 10 KB üstü gövde 413, çözümlenmeden", async (endpoint) => {
    const userId = await createUser();
    endpoint.signIn(userId);

    expect((await endpoint.call("x".repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
  });

  it("moderasyon üçlüsünde bozuk URL id'si gövdeden önce gelir: koca gövde bile önce 400", async () => {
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

  it("Content-Length olmadan akan büyük gövde de 413 alır (answer)", async () => {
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

describe("gövde id'leri — pozitif tam sayı, Postgres integer aralığı", () => {
  it.each([0, -1, 1.5, 2_147_483_648, "3", null])(
    "answer: geçersiz id (%p) 400 döner",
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
    ["sessionId bozuk, questionId sağlam", { sessionId: 1.5, questionId: 7 }],
    ["sessionId sağlam, questionId bozuk", { sessionId: 7, questionId: 1.5 }],
  ])("answer: %s → 400", async (_label, ids) => {
    const userId = await createUser();
    asPlayer(userId);

    const response = await answerRoute(
      requestWith("http://localhost/api/answer", JSON.stringify({ ...ids, answer: "x" })),
    );

    expect(response.status).toBe(400);
  });

  it("answer: aralıkta olan id sıradan yoldan devam eder — var olmayan satır 404", async () => {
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
    "finish: geçersiz sessionId (%p) 400 döner",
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
    "report: geçersiz id (%p) 400 döner",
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
    ["sessionId bozuk, questionId sağlam", { sessionId: 1.5, questionId: 7 }],
    ["sessionId sağlam, questionId bozuk", { sessionId: 7, questionId: 1.5 }],
  ])("report: %s → 400", async (_label, ids) => {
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

describe("gönderilen cevabın uzunluğu (answer)", () => {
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

  it("100 karakter geçer; 101 karakter 400 ile reddedilir", async () => {
    expect((await answerOnce("x".repeat(100))).status).toBe(200);
    expect((await answerOnce("x".repeat(101))).status).toBe(400);
  });

  it("100 KARAKTER sayılır, 100 UTF-16 birimi değil: 100 emoji geçer", async () => {
    expect((await answerOnce("🧿".repeat(100))).status).toBe(200);
  });

  it("metin olmayan cevap 400 döner (recordAnswer'a sayı sızmaz)", async () => {
    expect((await answerOnce(7)).status).toBe(400);
  });
});

describe("tam 26 harfli oyun, tek dakika, yüksek hız", () => {
  it("tek oturum: başlat, 26 harfi cevapla, bitir — hiçbir istek 429 almaz", async () => {
    const userId = await createUser();
    asPlayer(userId);

    for (const letter of TURKISH_ALPHABET) await dealQuestion(letter);
    const ownIds = new Set(owned.questions.map((q) => q.id));

    // 1) Başlatma.
    const startResponse = await startGame(requestWith("http://localhost/api/game", undefined));
    expect(startResponse.status).toBe(200);
    const started = await startResponse.json();
    trackSession(started.sessionId);

    const dealt = started.questions as { questionId: number; letter: string }[];
    expect(dealt).toHaveLength(26);
    // Kurulan sorular testin kendi soruları — hepsi.
    for (const question of dealt) {
      expect(ownIds.has(question.questionId), `harf ${question.letter}`).toBe(true);
    }
    expect(dealt.map((q) => q.letter).sort()).toEqual([...TURKISH_ALPHABET].sort());

    // 2) AYNI oturuma 26 cevap.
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
      expect(response.status, `harf ${question.letter}`).toBe(200);
      expect(await response.json()).toEqual({ outcome: "correct" });
    }

    // 3) AYNI oturumu bitir.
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

describe("kaplama", () => {
  /** app/api altında route.ts'i olan her klasör; auth hariç. */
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

  it("auth dışındaki her route bu dosyanın matrisindedir", () => {
    expect(routeFoldersUnder("app/api").sort()).toEqual(ENDPOINTS.map((e) => e.folder).sort());
  });
});
