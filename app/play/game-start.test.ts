import { describe, expect, it, vi } from "vitest";

import { createFinishFlow, type FinishState } from "../../lib/finish-flow";
import type { RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import type { FinishResult } from "../../lib/submit-finish";
import {
  clearGameState,
  createGameStarter,
  fetchNewGame,
  type PlayPhase,
  type QuestionInfo,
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
  questions: [
    { questionId: 1, letter: "a", clue: "İlk harf ipucu" },
    { questionId: 2, letter: "b", clue: "İkinci harf ipucu" },
  ],
};

const GAME_TWO: StartedGame = {
  sessionId: 20,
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

describe("fetchNewGame", () => {
  it("200 ve geçerli gövdede oyunu döner", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(GAME_ONE));

    expect(await fetchNewGame(fetchImpl as unknown as typeof fetch)).toEqual({
      ok: true,
      game: GAME_ONE,
    });
  });

  it("ağ hatası fırlattığında asılı kalmaz, ok=false döner", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await fetchNewGame(fetchImpl as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
  });

  it("429: sunucunun söylediği beklenecek saniyeyi taşır; başlık yoksa taşımaz", async () => {
    const limited = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Çok fazla istek" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "17" },
        }),
    );

    expect(await fetchNewGame(limited as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
      retryAfterSeconds: 17,
    });

    const noHeader = vi.fn(async () => jsonResponse({ error: "Çok fazla istek" }, 429));
    expect(await fetchNewGame(noHeader as unknown as typeof fetch)).toEqual({
      ok: false,
      unauthorized: false,
    });
  });

  it("401 yanıtını unauthorized=true olarak ayırır; 500 ve bozuk gövdede unauthorized=false döner", async () => {
    const unauth = vi.fn(async () => jsonResponse({ error: "Giriş gerekli" }, 401));
    const serverErr = vi.fn(async () => jsonResponse({ error: "Hata" }, 500));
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

describe("createGameStarter — başlangıç hatası, 401, yeniden dene ve yeniden oyna", () => {
  it("fırlatan istek (ağ yok) 'Yükleniyor'da kalmaz, 'error' durumuna geçer; 'Yeniden dene' sayfayı yenilemeden başlatır", async () => {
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

    // "Yeniden dene"
    await h.starter.start();
    expect(rawFetch).toHaveBeenCalledTimes(2);
    expect(h.state.phase).toBe("playing");
    expect(h.state.sessionId).toBe(10);
    expect(h.state.selectedLetter).toBe("a");
    expect(h.state.startedAt).toBe(5_000);
    expect(h.state.nowValue).toBe(5_000);
  });

  it("401 yanıtında hata ekranına düşmeden /giris yönlendirmesini tetikler", async () => {
    const rawFetch = vi.fn(async () => jsonResponse({ error: "Giriş gerekli" }, 401));
    const h = createHarness({
      fetchGame: () => fetchNewGame(rawFetch as unknown as typeof fetch),
    });

    await h.starter.start();

    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(h.state.phase).toBe("loading");
  });

  it("'Yeniden oyna' önceki oyunun TÜM durumunu temizler ve yeni oyunun da bitirilebilmesini sağlar", async () => {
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

    // 1. oyun başlar
    await h.starter.start();
    expect(h.state.sessionId).toBe(10);

    // 1. oyun biter (finishFlow.finished = true olur), metin/hata/süre/şikâyet formu dolar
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

    // 2. oyun ("Yeniden oyna"): ağ yanıtı dönmeden ÖNCE bile tüm eski durum silinmiş olmalı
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
    // Uçarken kalan eski cevabın isteği de yeni oyunu kilitlemesin
    expect(h.resetAnswerFlight).toHaveBeenCalledTimes(2);

    // Ağ yanıtı gelir -> 2. oyun temiz halkayla, yeni harfle ve taze sayaçla başlar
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

    // Yeni finishFlow örneği sayesinde 2. oyun da bitirilebilir (eski kilit kalmamıştır)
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

  it("çift dokunuşla art arda iki kez başlatıldığında yalnızca TEK istek atar", async () => {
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

describe("createGameStarter + createReportManager — yeni oyunda eski şikâyetin dönüşü", () => {
  it("şikâyet uçarken 'Yeniden oyna' basılırsa eski isteğin geç gelen yanıtı yeni oyuna sızmaz", async () => {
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

    // Yeni oyun başlar
    await h.starter.start();
    expect(h.state.reports).toEqual({});

    // Eski oyunun şikâyet isteği sonradan tamamlanır
    resolveOldReport({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state.reports).toEqual({});
  });
});
