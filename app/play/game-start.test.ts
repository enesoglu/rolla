import { describe, expect, it, vi } from "vitest";

import { GAME_DURATION_MS, remainingSeconds } from "../../lib/countdown";
import { createFinishFlow, type FinishState } from "../../lib/finish-flow";
import type { RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import type { FinishResult } from "../../lib/submit-finish";
import {
  clearGameState,
  createGameStarter,
  fetchNewGame,
  fetchRunningGame,
  type PlayPhase,
  type QuestionInfo,
  type ResumeGameResult,
  type StartedGame,
  type StartGameResult,
} from "./game-start";
import { createReportManager } from "./report-manager";
import {
  postReport,
  type ReportSendResult,
  type RowReportState,
} from "./report-controls";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const GAME_ONE: StartedGame = {
  sessionId: 10,
  elapsedMs: 0,
  questions: [
    { questionId: 1, letter: "a", clue: "İlk harf ipucu" },
    { questionId: 2, letter: "b", clue: "İkinci harf ipucu" },
  ],
};

const GAME_TWO: StartedGame = {
  sessionId: 20,
  elapsedMs: 0,
  questions: [
    { questionId: 3, letter: "ç", clue: "Yeni oyun ç ipucu" },
    { questionId: 4, letter: "d", clue: "Yeni oyun d ipucu" },
  ],
};

const SAMPLE_ITEM: AnswerKeyItem = {
  letter: "a",
  questionId: 1,
  clue: "İlk harf ipucu",
  outcome: "wrong",
  submittedAnswer: "elma",
  correctAnswer: "armut",
};

function createHarness(options: {
  fetchGame: () => Promise<StartGameResult>;
  running?: ResumeGameResult;
  now?: () => number;
  sendReport?: typeof postReport;
}) {
  let phase: PlayPhase = "loading";
  let sessionId: number | null = null;
  let questionsByLetter = new Map<string, QuestionInfo>();
  let ring: RingState = {};
  let selectedLetter: string | null = null;
  let answerText = "";
  let errorMessage: string | null = null;
  let startedAt: number | null = null;
  let nowValue = 0;
  let finishResult: FinishResult | null = null;
  let elapsedSeconds = 0;
  let finishState: FinishState = { busy: false, failed: false, retryAfterSeconds: null };
  let finishFlow = createFinishFlow((s) => {
    finishState = s;
  });
  let reports: Record<number, RowReportState> = {};
  let starting = false;
  const onUnauthorized = vi.fn();
  const resetAnswerFlight = vi.fn();
  const onNothingLeft = vi.fn();

  const updateReports = (
    updater:
      | Record<number, RowReportState>
      | ((prev: Record<number, RowReportState>) => Record<number, RowReportState>),
  ) => {
    reports = typeof updater === "function" ? updater(reports) : updater;
  };

  const reportManager = createReportManager({
    getSessionId: () => sessionId,
    getReports: () => reports,
    updateReports,
    send: options.sendReport,
  });

  const starter = createGameStarter(
    {
      now: options.now ?? (() => 1_000),
      fetchGame: options.fetchGame,
      fetchRunningGame: async () => options.running ?? { ok: true, game: null },
      onNothingLeft,
      onUnauthorized,
      resetForNewGame: () =>
        clearGameState({
          setSessionId: (v) => {
            sessionId = v;
          },
          setQuestionsByLetter: (v) => {
            questionsByLetter = v;
          },
          setRing: (v) => {
            ring = v;
          },
          setSelectedLetter: (v) => {
            selectedLetter = v;
          },
          setAnswerText: (v) => {
            answerText = v;
          },
          setErrorMessage: (v) => {
            errorMessage = v;
          },
          setStartedAt: (v) => {
            startedAt = v;
          },
          setFinishResult: (v) => {
            finishResult = v;
          },
          setElapsedSeconds: (v) => {
            elapsedSeconds = v;
          },
          setFinishState: (v) => {
            finishState = v;
          },
          resetFinishFlow: () => {
            finishFlow = createFinishFlow((s) => {
              finishState = s;
            });
          },
          resetAnswerFlight,
          setReports: updateReports,
          resetReportManager: () => reportManager.reset(),
        }),
      setPhase: (v) => {
        phase = v;
      },
      setSessionId: (v) => {
        sessionId = v;
      },
      setQuestionsByLetter: (v) => {
        questionsByLetter = v;
      },
      setRing: (v) => {
        ring = v;
      },
      setSelectedLetter: (v) => {
        selectedLetter = v;
      },
      setStartedAt: (v) => {
        startedAt = v;
      },
      setNow: (v) => {
        nowValue = v;
      },
    },
    (busy) => {
      starting = busy;
    },
  );

  return {
    starter,
    reportManager,
    onUnauthorized,
    resetAnswerFlight,
    onNothingLeft,
    get state() {
      return {
        phase,
        sessionId,
        questionsByLetter,
        ring,
        selectedLetter,
        answerText,
        errorMessage,
        startedAt,
        nowValue,
        finishResult,
        elapsedSeconds,
        finishState,
        finishFlow,
        reports,
        starting,
      };
    },
    dirtyGameplayState(dirty: {
      answerText: string;
      errorMessage: string;
      elapsedSeconds: number;
      finishResult: FinishResult;
      finishState: FinishState;
    }) {
      answerText = dirty.answerText;
      errorMessage = dirty.errorMessage;
      elapsedSeconds = dirty.elapsedSeconds;
      finishResult = dirty.finishResult;
      finishState = dirty.finishState;
    },
    setPhase(next: PlayPhase) {
      phase = next;
    },
  };
}

it("shows the same time after a delayed deal and an immediate resume", async () => {
  const game = { ...GAME_ONE, elapsedMs: 8_000 };
  const h = createHarness({
    now: () => 10_000,
    fetchGame: () => fetchNewGame(async () => jsonResponse(game)),
    running: {
      ok: true,
      game: {
        ...game,
        lastLetter: null,
        questions: game.questions.map((question) => ({ ...question, outcome: "unanswered" })),
      },
    },
  });
  const timeLeft = () => remainingSeconds(h.state.startedAt!, GAME_DURATION_MS, h.state.nowValue);

  await h.starter.start();
  expect(timeLeft()).toBe(292);
  await h.starter.open();
  expect(timeLeft()).toBe(292);
});

describe("fetchNewGame", () => {
  it("returns ok=true and the game on 200 with a valid body", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(GAME_ONE));

    expect(await fetchNewGame(fetchImpl as unknown as typeof fetch)).toEqual({
      ok: true,
      game: GAME_ONE,
    });
  });

  it("returns ok=false without hanging when fetch throws a network error", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await fetchNewGame(fetchImpl as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
  });

  it("429: carries the server's wait seconds when Retry-After is present; omits otherwise", async () => {
    const limited = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Too many requests" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "17" },
        }),
    );

    expect(await fetchNewGame(limited as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
      retryAfterSeconds: 17,
    });

    const noHeader = vi.fn(async () => jsonResponse({ error: "Too many requests" }, 429));
    expect(await fetchNewGame(noHeader as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
  });

  it("separates 401 as unauthorized=true; returns unauthorized=false for 500 and invalid bodies", async () => {
    const unauth = vi.fn(async () => jsonResponse({ error: "Sign-in required" }, 401));
    const serverErr = vi.fn(async () => jsonResponse({ error: "Error" }, 500));
    const htmlBody = vi.fn(async () => new Response("<html/>", { status: 200 }));

    expect(await fetchNewGame(unauth as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: true,
    });
    expect(await fetchNewGame(serverErr as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
    expect(await fetchNewGame(htmlBody as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
  });
});

describe("createGameStarter — start error, 401, retry and play again", () => {
  it("does not stay stuck on loading when fetch throws; transitions to error and retries without reload", async () => {
    let attempt = 0;
    const rawFetch = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new TypeError("NetworkError");
      return jsonResponse(GAME_ONE);
    });
    const h = createHarness({
      fetchGame: () => fetchNewGame(rawFetch as unknown as typeof fetch),
      now: () => 5_000,
    });

    await h.starter.start();
    expect(h.state.phase).toBe("error");
    expect(h.onUnauthorized).not.toHaveBeenCalled();

    // "Try again"
    await h.starter.start();
    expect(rawFetch).toHaveBeenCalledTimes(2);
    expect(h.state.phase).toBe("playing");
    expect(h.state.sessionId).toBe(10);
    expect(h.state.selectedLetter).toBe("a");
    expect(h.state.startedAt).toBe(5_000);
    expect(h.state.nowValue).toBe(5_000);
  });

  it("triggers /login redirect without falling into error screen on 401", async () => {
    const rawFetch = vi.fn(async () => jsonResponse({ error: "Sign-in required" }, 401));
    const h = createHarness({
      fetchGame: () => fetchNewGame(rawFetch as unknown as typeof fetch),
    });

    await h.starter.start();

    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(h.state.phase).toBe("loading");
  });

  it("'Play again' clears ALL state from the previous game and lets the new game finish too", async () => {
    const games = [GAME_ONE, GAME_TWO];
    let clock = 10_000;
    const fetchGame = vi.fn(async (): Promise<StartGameResult> => ({
      ok: true,
      game: games.shift()!,
    }));

    const h = createHarness({
      fetchGame,
      now: () => clock,
    });

    // Game 1 starts
    await h.starter.start();
    expect(h.state.sessionId).toBe(10);

    // Game 1 finishes (finishFlow.finished = true), text/error/duration/report form populated
    const firstFinishResult: FinishResult = {
      correctCount: 1,
      wrongCount: 1,
      passCount: 0,
      answerKey: [SAMPLE_ITEM],
    };
    await h.state.finishFlow.run("manual", h.state.sessionId, {
      submit: async () => ({ ok: true, result: firstFinishResult }),
      onFinished: () => {
        h.setPhase("finished");
      },
    });
    h.dirtyGameplayState({
      answerText: "yarım kalan yazı",
      errorMessage: "Cevap gönderilemedi. Tekrar dene.",
      elapsedSeconds: 276,
      finishResult: firstFinishResult,
      finishState: { busy: false, failed: true, retryAfterSeconds: null },
    });
    h.reportManager.handlers.onOpen(SAMPLE_ITEM.questionId);
    h.reportManager.handlers.onTypeChange(SAMPLE_ITEM.questionId, "alt_answer_valid");
    h.reportManager.handlers.onNoteChange(SAMPLE_ITEM.questionId, "eski oyunun notu");
    expect(h.state.reports[SAMPLE_ITEM.questionId]?.open).toBe(true);

    // Game 2 ("Play again"): all old state must be cleared even BEFORE the network response returns
    let releaseSecondGame!: (res: StartGameResult) => void;
    fetchGame.mockImplementationOnce(
      () =>
        new Promise<StartGameResult>((resolve) => {
          releaseSecondGame = resolve;
        }),
    );

    clock = 90_000;
    const pendingSecondStart = h.starter.start();

    expect(h.state.phase).toBe("loading");
    expect(h.state.starting).toBe(true);
    expect(h.state.sessionId).toBeNull();
    expect(h.state.questionsByLetter.size).toBe(0);
    expect(h.state.ring).toEqual({});
    expect(h.state.selectedLetter).toBeNull();
    expect(h.state.answerText).toBe("");
    expect(h.state.errorMessage).toBeNull();
    expect(h.state.startedAt).toBeNull();
    expect(h.state.elapsedSeconds).toBe(0);
    expect(h.state.finishResult).toBeNull();
    expect(h.state.finishState).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
    expect(h.state.reports).toEqual({});
    // An in-flight old answer request must not lock the new game either
    expect(h.resetAnswerFlight).toHaveBeenCalledTimes(2);

    // Network responds -> Game 2 starts with clean ring, new letter and fresh timer
    releaseSecondGame({ ok: true, game: GAME_TWO });
    await pendingSecondStart;

    expect(h.state.starting).toBe(false);
    expect(h.state.phase).toBe("playing");
    expect(h.state.sessionId).toBe(20);
    expect(h.state.selectedLetter).toBe("ç");
    expect(h.state.ring).toEqual({ ç: "active", d: "idle" });
    expect(h.state.ring.a).toBeUndefined();
    expect(h.state.startedAt).toBe(90_000);
    expect(h.state.nowValue).toBe(90_000);

    // Thanks to the fresh finishFlow instance, Game 2 can also finish (no stale lock)
    const onSecondFinished = vi.fn();
    await h.state.finishFlow.run("manual", h.state.sessionId, {
      submit: async () => ({
        ok: true,
        result: { correctCount: 2, wrongCount: 0, passCount: 0, answerKey: [] },
      }),
      onFinished: onSecondFinished,
    });
    expect(onSecondFinished).toHaveBeenCalledTimes(1);
  });

  it("sends only ONE request when double-tapped to start twice in a row", async () => {
    let resolveFetch!: (res: StartGameResult) => void;
    const fetchGame = vi.fn(
      () =>
        new Promise<StartGameResult>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const h = createHarness({ fetchGame });

    const firstTap = h.starter.start();
    const secondTap = h.starter.start();

    expect(fetchGame).toHaveBeenCalledTimes(1);

    resolveFetch({ ok: true, game: GAME_ONE });
    await Promise.all([firstTap, secondTap]);

    expect(fetchGame).toHaveBeenCalledTimes(1);
    expect(h.state.sessionId).toBe(10);
  });
});

describe("createGameStarter + createReportManager — old report returning during new game", () => {
  it("late response from an in-flight report does not leak into a new game after 'Play again'", async () => {
    let resolveOldReport!: (result: ReportSendResult) => void;
    const sendReport = vi.fn(
      () =>
        new Promise<ReportSendResult>((resolve) => {
          resolveOldReport = resolve;
        }),
    );
    const games = [GAME_ONE, GAME_TWO];
    const h = createHarness({
      fetchGame: async () => ({ ok: true, game: games.shift()! }),
      sendReport,
    });

    await h.starter.start();
    h.reportManager.handlers.onOpen(SAMPLE_ITEM.questionId);
    h.reportManager.handlers.onTypeChange(SAMPLE_ITEM.questionId, "wrong_answer");
    h.reportManager.handlers.onSend(SAMPLE_ITEM);

    // New game starts
    await h.starter.start();
    expect(h.state.reports).toEqual({});

    // Old game's report request completes later
    resolveOldReport({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state.reports).toEqual({});
  });
});

describe("opening the page", () => {
  const RESUMED = {
    sessionId: 30,
    elapsedMs: 42_000,
    lastLetter: "b",
    questions: [
      { questionId: 1, letter: "a", clue: "c1", outcome: "correct" as const },
      { questionId: 2, letter: "b", clue: "c2", outcome: "passed" as const },
      { questionId: 3, letter: "c", clue: "c3", outcome: "unanswered" as const },
    ],
  };

  it("waits on the ready screen without dealing a game when none is running", async () => {
    const fetchGame = vi.fn();
    const h = createHarness({ fetchGame });
    await h.starter.open();
    expect(h.state.phase).toBe("ready");
    expect(h.state.startedAt).toBeNull();
    expect(fetchGame).not.toHaveBeenCalled();
  });

  it("goes back into a running game with the used time already gone", async () => {
    const h = createHarness({
      fetchGame: vi.fn(),
      now: () => 100_000,
      running: { ok: true, game: RESUMED },
    });
    await h.starter.open();
    expect(h.state.phase).toBe("playing");
    expect(h.state.sessionId).toBe(30);
    expect(h.state.startedAt).toBe(58_000);
    expect(h.state.selectedLetter).toBe("c");
    expect(h.state.ring).toEqual({ a: "correct", b: "passed", c: "active" });
    expect(h.onNothingLeft).not.toHaveBeenCalled();
  });

  it("shows the error screen when the check fails and redirects on 401", async () => {
    const down = createHarness({ fetchGame: vi.fn(), running: { ok: false, unauthorized: false } });
    await down.starter.open();
    expect(down.state.phase).toBe("error");

    const out = createHarness({ fetchGame: vi.fn(), running: { ok: false, unauthorized: true } });
    await out.starter.open();
    expect(out.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("fetchRunningGame asks with GET for its locale and refuses a malformed game", async () => {
    const good = vi.fn(async () => jsonResponse({ game: RESUMED }));
    expect(await fetchRunningGame(good as unknown as typeof fetch, "en")).toEqual({
      ok: true,
      game: RESUMED,
    });
    expect(good).toHaveBeenCalledWith(
      "/api/game?locale=en",
      expect.objectContaining({ method: "GET" }),
    );

    const none = vi.fn(async () => jsonResponse({ game: null }));
    expect(await fetchRunningGame(none as unknown as typeof fetch)).toEqual({ ok: true, game: null });
    const bad = vi.fn(async () => jsonResponse({ game: { ...RESUMED, elapsedMs: "x" } }));
    expect((await fetchRunningGame(bad as unknown as typeof fetch)).ok).toBe(false);
  });
});
