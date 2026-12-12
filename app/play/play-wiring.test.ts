import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { FinishActions, FinishState } from "../../lib/finish-flow";
import { GAME_DURATION_MS } from "../../lib/countdown";
import type { ResolveActions } from "../../lib/resolve-answer";
import type { RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import type { SubmitAnswerRequest, SubmitResult } from "../../lib/submit-answer";
import type { FinishResult, SubmitFinishResult } from "../../lib/submit-finish";
import { type PlayPhase, type QuestionInfo, type StartedGame } from "./game-start";
import { findOne, handler } from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";
import {
  createPlayWiring,
  finishFailureMessage,
  guardResolveActions,
  reportFocusTargets,
  resolveElapsedSeconds,
  type PlayWiringDeps,
} from "./play-wiring";
import { INITIAL_ROW_REPORT_STATE, type RowReportState } from "./report-controls";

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

const SAMPLE_FINISH: FinishResult = {
  correctCount: 1,
  wrongCount: 1,
  passCount: 0,
  answerKey: [SAMPLE_ITEM],
};

function createWiringHarness(options: {
  fetchGame?: () => ReturnType<PlayWiringDeps["fetchGame"]>;
  submitAnswer?: PlayWiringDeps["submitAnswer"];
  submitFinish?: FinishActions["submit"];
  now?: () => number;
} = {}) {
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
  let pending = false;
  let reports: Record<number, RowReportState> = {};
  let starting = false;
  let mounted = true;

  const onUnauthorized = vi.fn();
  const playOutcomeSound = vi.fn();

  const wiring = createPlayWiring({
    fetchGame: options.fetchGame ?? (async () => ({ ok: true, game: GAME_ONE })),
    submitAnswer:
      options.submitAnswer ??
      (async (): Promise<SubmitResult> => ({ ok: true, outcome: "correct" })),
    submitFinish: options.submitFinish ?? (async () => ({ ok: true, result: SAMPLE_FINISH })),
    playOutcomeSound,
    now: options.now ?? (() => 1_000),
    isMounted: () => mounted,
    onUnauthorized,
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
    setAnswerText: (v) => {
      answerText = v;
    },
    setErrorMessage: (v) => {
      errorMessage = v;
    },
    setStartedAt: (v) => {
      startedAt = v;
    },
    setNow: (v) => {
      nowValue = v;
    },
    setPending: (v) => {
      pending = v;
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
    setReports: (v) => {
      reports = v;
    },
    setStarting: (v) => {
      starting = v;
    },
  });

  return {
    wiring,
    playOutcomeSound,
    onUnauthorized,
    setMounted(value: boolean) {
      mounted = value;
    },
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
        pending,
        reports,
        starting,
      };
    },
  };
}

describe("resolveElapsedSeconds", () => {
  it("istemci saatinden hesaplar ve 0..300 aralığına sıkıştırır", () => {
    expect(resolveElapsedSeconds(10_000, 286_000)).toBe(276);
    expect(resolveElapsedSeconds(10_000, 500_000)).toBe(300);
    expect(resolveElapsedSeconds(null, 286_000)).toBe(0);
  });
});

describe("guardResolveActions", () => {
  function makeActions(): ResolveActions {
    return {
      submit: vi.fn(),
      playOutcome: vi.fn(),
      setRing: vi.fn(),
      setSelectedLetter: vi.fn(),
      setAnswerText: vi.fn(),
      setError: vi.fn(),
      finishGame: vi.fn(),
    };
  }

  it("oyun hâlâ sürüyorsa sonucu olduğu gibi uygular", () => {
    const actions = makeActions();
    const guarded = guardResolveActions(actions, () => true);

    guarded.playOutcome("correct");
    guarded.setRing({});
    guarded.setSelectedLetter("b");
    guarded.setAnswerText("");
    guarded.setError(null);
    guarded.finishGame();

    expect(actions.playOutcome).toHaveBeenCalledWith("correct");
    expect(actions.setRing).toHaveBeenCalledWith({});
    expect(actions.setSelectedLetter).toHaveBeenCalledWith("b");
    expect(actions.setAnswerText).toHaveBeenCalledWith("");
    expect(actions.setError).toHaveBeenCalledWith(null);
    expect(actions.finishGame).toHaveBeenCalledTimes(1);
  });

  it("oyun bittiğinde eski cevabın geç gelen sonucunu yutar: halka, harf, metin, hata, ses ve bitirme hiç değişmez", () => {
    const actions = makeActions();
    const guarded = guardResolveActions(actions, () => false);

    guarded.playOutcome("correct");
    guarded.setRing({});
    guarded.setSelectedLetter("b");
    guarded.setAnswerText("");
    guarded.setError("Cevap gönderilemedi. Tekrar dene.");
    guarded.finishGame();

    expect(actions.playOutcome).not.toHaveBeenCalled();
    expect(actions.setRing).not.toHaveBeenCalled();
    expect(actions.setSelectedLetter).not.toHaveBeenCalled();
    expect(actions.setAnswerText).not.toHaveBeenCalled();
    expect(actions.setError).not.toHaveBeenCalled();
    expect(actions.finishGame).not.toHaveBeenCalled();
  });

  it("submit'i her durumda iletir: istek çoktan atılmıştır", () => {
    const actions = makeActions();
    const guarded = guardResolveActions(actions, () => false);
    const request: SubmitAnswerRequest = { sessionId: 10, questionId: 1, answer: "elma" };

    void guarded.submit(request);

    expect(actions.submit).toHaveBeenCalledWith(request);
  });
});

describe("createPlayWiring — üretim akışı: uçarken kalan cevap", () => {
  it("cevap uçarken süre dolup 'Yeniden oyna' açılırsa eski cevap hiçbir şeyi değiştirmez: ses yok, durum yok, odak geri gelmez", async () => {
    let releaseAnswer!: (result: SubmitResult) => void;
    const submitAnswer = vi.fn(
      () => new Promise<SubmitResult>((resolve) => {
        releaseAnswer = resolve;
      }),
    );
    const games = [GAME_ONE, GAME_TWO];
    let clock = 10_000;

    const h = createWiringHarness({
      fetchGame: async () => ({ ok: true, game: games.shift()! }),
      submitAnswer,
      now: () => clock,
    });

    // 1. oyun başlar, cevap uçarken süre dolar
    await h.wiring.starter.start();
    expect(h.state.phase).toBe("playing");
    expect(h.state.selectedLetter).toBe("a");

    const lateAnswer = h.wiring.resolveCurrent("elma", h.state.ring);
    expect(submitAnswer).toHaveBeenCalledTimes(1);

    clock = 10_000 + GAME_DURATION_MS;
    await h.wiring.handleTick();
    expect(h.state.phase).toBe("finished");

    // "Yeniden oyna": yeni oyun, yeni harf
    await h.wiring.starter.start();
    expect(h.state.phase).toBe("playing");
    expect(h.state.selectedLetter).toBe("ç");
    const freshRing = { ...h.state.ring };

    // Eski oyunun cevabı ŞİMDİ dönüyor
    releaseAnswer({ ok: true, outcome: "correct" });
    await expect(lateAnswer).resolves.toBe(false);

    expect(h.playOutcomeSound).not.toHaveBeenCalled();
    expect(h.state.ring).toEqual(freshRing);
    expect(h.state.selectedLetter).toBe("ç");
    expect(h.state.answerText).toBe("");
    expect(h.state.errorMessage).toBeNull();
  });

  it("sonuç ekranı gösterildikten sonra gelen cevap da (oturum aynı kalsa bile) yok sayılır", async () => {
    let releaseAnswer!: (result: SubmitResult) => void;
    const submitAnswer = vi.fn(
      () => new Promise<SubmitResult>((resolve) => {
        releaseAnswer = resolve;
      }),
    );
    const h = createWiringHarness({ submitAnswer, now: () => 10_000 });

    await h.wiring.starter.start();
    const lateAnswer = h.wiring.resolveCurrent("elma", h.state.ring);

    // Oyuncu oyunu elle bitirdi, sonuçlar görünüyor
    await h.wiring.finishGame("manual");
    expect(h.state.phase).toBe("finished");

    releaseAnswer({ ok: true, outcome: "correct" });
    await expect(lateAnswer).resolves.toBe(false);
    expect(h.playOutcomeSound).not.toHaveBeenCalled();
  });

  it("sayfa gidince (unmount) geç gelen cevap yine yok sayılır", async () => {
    let releaseAnswer!: (result: SubmitResult) => void;
    const submitAnswer = vi.fn(
      () => new Promise<SubmitResult>((resolve) => {
        releaseAnswer = resolve;
      }),
    );
    const h = createWiringHarness({ submitAnswer });

    await h.wiring.starter.start();
    const lateAnswer = h.wiring.resolveCurrent("elma", h.state.ring);

    h.setMounted(false);
    releaseAnswer({ ok: true, outcome: "correct" });
    await expect(lateAnswer).resolves.toBe(false);
    expect(h.playOutcomeSound).not.toHaveBeenCalled();
  });

  it("oyun sürerken cevap normal uygulanır ve odak geri verilebilir", async () => {
    const submitAnswer = vi.fn(
      async (): Promise<SubmitResult> => ({ ok: true, outcome: "correct" }),
    );
    const h = createWiringHarness({ submitAnswer });

    await h.wiring.starter.start();

    await expect(h.wiring.resolveCurrent("elma", h.state.ring)).resolves.toBe(true);
    expect(h.playOutcomeSound).toHaveBeenCalledWith("correct");
    expect(h.state.answerText).toBe("");
    expect(h.state.selectedLetter).toBe("b");
  });
});

describe("createPlayWiring — ekran henüz yetişmemişken gelen cevap", () => {
  it("PlayClient forma bu fabrikanın işleyicisini, ekrandaki halkayla verir", () => {
    const source = readFileSync(join(__dirname, "play-client.tsx"), "utf8");
    expect(source).toContain("onResolve: wiring.answerHandler(ring),");
    expect(source).not.toMatch(/resolveCurrent\(/);
  });

  it("son kalan soru pas geçilince harf aynı kalsa da ikinci Enter istek atmaz", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "passed" }));
    const h = createWiringHarness({ submitAnswer });
    await h.wiring.starter.start();
    // Yalnız "a" kalmış: pas geçince halka "a"ya döner.
    for (const letter of Object.keys(h.state.ring)) {
      if (letter !== "a") h.state.ring[letter] = "correct";
    }
    const shownRing = h.state.ring;

    await h.wiring.resolveCurrent("", shownRing);
    expect(h.state.selectedLetter).toBe("a");
    await expect(h.wiring.resolveCurrent("eski metin", shownRing)).resolves.toBe(true);

    expect(submitAnswer).toHaveBeenCalledTimes(1);
  });

  it("eski oyunun işleyicisi, yeni oyun aynı harfle açılınca istek atmaz", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "correct" }));
    const games = [GAME_ONE, { ...GAME_ONE, sessionId: 30 }];
    const h = createWiringHarness({ fetchGame: async () => ({ ok: true, game: games.shift()! }), submitAnswer });
    await h.wiring.starter.start();
    const oldHandler = h.wiring.answerHandler(h.state.ring);
    await h.wiring.finishGame("manual");
    await h.wiring.starter.start();
    expect(h.state.selectedLetter).toBe("a");

    await expect(oldHandler("elma")).resolves.toBe(true);
    expect(submitAnswer).not.toHaveBeenCalled();
  });

  it("harf ilerledi ama form eskisini gösteriyorsa ikinci Enter istek atmaz", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "wrong" }));
    const h = createWiringHarness({ submitAnswer });
    await h.wiring.starter.start();

    const shownRing = h.state.ring;
    await h.wiring.resolveCurrent("elma", shownRing);
    expect(h.state.selectedLetter).toBe("b");
    await expect(h.wiring.resolveCurrent("elma", shownRing)).resolves.toBe(true);

    expect(submitAnswer).toHaveBeenCalledTimes(1);
    expect(h.state.selectedLetter).toBe("b");
  });

  it("oyun bitti ama form hâlâ ekrandaysa cevap gönderilmez", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "correct" }));
    const h = createWiringHarness({ submitAnswer });
    await h.wiring.starter.start();
    await h.wiring.finishGame("manual");

    await expect(h.wiring.resolveCurrent("elma", h.state.ring)).resolves.toBe(false);

    expect(submitAnswer).not.toHaveBeenCalled();
    expect(h.playOutcomeSound).not.toHaveBeenCalled();
  });

  it("form üzerinden: süre dolup yeni oyun açılınca geç cevap yeni kutuya odak vermez", async () => {
    let releaseAnswer!: (result: SubmitResult) => void;
    const submitAnswer = () => new Promise<SubmitResult>((resolve) => (releaseAnswer = resolve));
    const games = [GAME_ONE, GAME_TWO];
    let clock = 10_000;
    const h = createWiringHarness({
      fetchGame: async () => ({ ok: true, game: games.shift()! }),
      submitAnswer,
      now: () => clock,
    });
    await h.wiring.starter.start();

    // PlayClient'ın forma verdiği işleyici: `wiring.answerHandler(ring)`.
    const focus = vi.fn();
    const inputRef = { current: { focus } as unknown as HTMLInputElement };
    const form = AnswerForm({
      clue: "İlk harf ipucu",
      answerText: "elma",
      onAnswerChange: vi.fn(),
      onResolve: h.wiring.answerHandler(h.state.ring),
      inputRef,
      flight: h.wiring.answerFlight,
      pending: false,
      error: null,
    });
    const submitted = handler(findOne(form, (el) => el.type === "form"), "onSubmit")({ preventDefault: vi.fn() });

    clock += GAME_DURATION_MS;
    await h.wiring.handleTick();
    await h.wiring.starter.start();
    // Yeni oyunun kutusu aynı ref'e oturur.
    const newFocus = vi.fn();
    inputRef.current = { focus: newFocus } as unknown as HTMLInputElement;
    releaseAnswer({ ok: true, outcome: "correct" });
    await submitted;

    expect(focus).toHaveBeenCalledTimes(1);
    expect(newFocus).not.toHaveBeenCalled();
    expect(h.state.selectedLetter).toBe("ç");
  });
});

describe("createPlayWiring — bitiş anı ve gösterilen süre", () => {
  it("süre oyuncunun bitirdiği anda kapanır, yanıtın beklemez; elle tekrar ilk anı korur", async () => {
    let clock = 10_000;
    let attempt = 0;
    const submitFinish = vi.fn(async (): Promise<SubmitFinishResult> => {
      attempt += 1;
      return attempt === 1
        ? { ok: false, reason: "network" }
        : { ok: true, result: SAMPLE_FINISH };
    });
    const h = createWiringHarness({ submitFinish, now: () => clock });

    await h.wiring.starter.start();
    expect(h.state.startedAt).toBe(10_000);

    // Oyuncu 120. saniyede bitirir; istek başarısız olur, oyun sürer
    clock = 130_000;
    await h.wiring.finishGame("manual");
    expect(h.state.finishState.failed).toBe(true);
    expect(h.state.phase).toBe("playing");

    // Elle tekrar 180. saniyede gelir: gösterilen süre İLK bitiş anından
    clock = 190_000;
    await h.wiring.finishGame("manual");
    expect(h.state.phase).toBe("finished");
    expect(h.state.elapsedSeconds).toBe(120);
  });

  it("başarısız bitirmeden sonra başka bir harf cevaplanırsa bitiş anı tazelenir", async () => {
    let clock = 10_000;
    const finishResults: SubmitFinishResult[] = [
      { ok: false, reason: "network" },
      { ok: true, result: SAMPLE_FINISH },
    ];
    const submitFinish = vi.fn(async () => finishResults.shift()!);
    const submitAnswer = vi.fn(
      async (): Promise<SubmitResult> => ({ ok: true, outcome: "wrong" }),
    );
    const h = createWiringHarness({ submitFinish, submitAnswer, now: () => clock });

    await h.wiring.starter.start();

    clock = 130_000;
    await h.wiring.finishGame("manual");
    expect(h.state.finishState.failed).toBe(true);

    // Oyuncu başka bir harfe cevap yazar: oyun sürüyor, bitiş anı silinir
    clock = 150_000;
    await h.wiring.resolveCurrent("yanlış cevap", h.state.ring);
    expect(h.state.selectedLetter).toBe("b");

    clock = 190_000;
    await h.wiring.finishGame("manual");
    expect(h.state.elapsedSeconds).toBe(180);
  });

  it("bitirme uçarken dönen cevap gösterilen süreyi değiştirmez", async () => {
    let clock = 10_000;
    let releaseFinish!: (result: SubmitFinishResult) => void;
    const submitFinish = () => new Promise<SubmitFinishResult>((resolve) => (releaseFinish = resolve));
    const h = createWiringHarness({ submitFinish, now: () => clock });
    await h.wiring.starter.start();

    clock = 130_000;
    const finishing = h.wiring.finishGame("manual");
    await h.wiring.resolveCurrent("elma", h.state.ring);
    clock = 139_000;
    releaseFinish({ ok: true, result: SAMPLE_FINISH });
    await finishing;

    expect(h.state.elapsedSeconds).toBe(120);
  });

  it("bitirme uçarken dönen cevap, o bitirme başarısız olursa tekrar denemenin anını da silmez", async () => {
    let clock = 10_000;
    let releaseFinish!: (result: SubmitFinishResult) => void;
    const submitFinish = vi.fn(
      () => new Promise<SubmitFinishResult>((resolve) => (releaseFinish = resolve)),
    );
    const h = createWiringHarness({ submitFinish, now: () => clock });
    await h.wiring.starter.start();

    clock = 130_000;
    const first = h.wiring.finishGame("manual");
    await h.wiring.resolveCurrent("elma", h.state.ring);
    releaseFinish({ ok: false, reason: "http", status: 500 });
    await first;
    expect(h.state.finishState.failed).toBe(true);

    clock = 170_000;
    const retry = h.wiring.finishGame("manual");
    releaseFinish({ ok: true, result: SAMPLE_FINISH });
    await retry;

    expect(h.state.elapsedSeconds).toBe(120);
  });

  it("saat doldurunca otomatik bitirme aynı anı kullanır", async () => {
    let clock = 10_000;
    const h = createWiringHarness({ now: () => clock });

    await h.wiring.starter.start();

    clock = 10_000 + GAME_DURATION_MS;
    await h.wiring.handleTick();
    expect(h.state.phase).toBe("finished");
    expect(h.state.elapsedSeconds).toBe(300);
  });
});

describe("reportFocusTargets", () => {
  const row = (patch: Partial<RowReportState>): RowReportState => ({
    ...INITIAL_ROW_REPORT_STATE,
    ...patch,
  });

  it("açılınca ilk seçenek, iptal edince düğme, gönderilince teşekkür metni hedeflenir", () => {
    expect(reportFocusTargets({}, { 7: row({ open: true }) })).toEqual([
      { questionId: 7, part: "firstOption" },
    ]);
    expect(reportFocusTargets({ 7: row({ open: true }) }, {})).toEqual([
      { questionId: 7, part: "trigger" },
    ]);
    expect(
      reportFocusTargets({ 7: row({ open: true, sending: true }) }, { 7: row({ done: true }) }),
    ).toEqual([{ questionId: 7, part: "thanks" }]);
  });

  it("durum değişmedikçe hedef yoktur", () => {
    expect(reportFocusTargets({}, {})).toEqual([]);
    expect(reportFocusTargets({ 7: row({ open: true }) }, { 7: row({ open: true }) })).toEqual([]);
    expect(reportFocusTargets({ 7: row({ done: true }) }, { 7: row({ done: true }) })).toEqual([]);
  });
});

describe("createPlayWiring — şikâyet odak geçişleri", () => {
  const row = (patch: Partial<RowReportState>): RowReportState => ({
    ...INITIAL_ROW_REPORT_STATE,
    ...patch,
  });

  it("satır açılınca ilk radyoya, iptal edilince 'Bildir' düğmesine, gönderilince teşekkür metnine odak verir", () => {
    const h = createWiringHarness();
    const questionId = 1;

    // Fabrikanın kayıt defteri her zaman nesne ref döndürür (tip sözleşmesi
    // ResultsScreen için `Ref | undefined` dediği için burada daraltıyoruz).
    const refs = h.wiring.reportRowRefs as {
      trigger: (id: number) => { current: HTMLButtonElement | null };
      firstOption: (id: number) => { current: HTMLInputElement | null };
      thanks: (id: number) => { current: HTMLParagraphElement | null };
    };
    const firstOption = { focus: vi.fn() };
    const trigger = { focus: vi.fn() };
    const thanks = { focus: vi.fn() };
    refs.firstOption(questionId).current = firstOption as unknown as HTMLInputElement;
    refs.trigger(questionId).current = trigger as unknown as HTMLButtonElement;
    refs.thanks(questionId).current = thanks as unknown as HTMLParagraphElement;

    // Açılış
    h.wiring.syncReportsFocus({ [questionId]: row({ open: true }) });
    expect(firstOption.focus).toHaveBeenCalledTimes(1);
    expect(trigger.focus).not.toHaveBeenCalled();

    // İptal
    h.wiring.syncReportsFocus({});
    expect(trigger.focus).toHaveBeenCalledTimes(1);

    // Yeniden açıp gönderme
    h.wiring.syncReportsFocus({ [questionId]: row({ open: true, type: "bad_clue" }) });
    h.wiring.syncReportsFocus({ [questionId]: row({ done: true }) });
    expect(firstOption.focus).toHaveBeenCalledTimes(2);
    expect(thanks.focus).toHaveBeenCalledTimes(1);
  });
});

describe("createPlayWiring — oyun başlatmada 401", () => {
  it("başlatma 401 ile reddedilirse bağlantı onUnauthorized'a gider (PlayClient /giris'e yönlendirir)", async () => {
    const h = createWiringHarness({
      fetchGame: async () => ({ ok: false, unauthorized: true }),
    });
    await h.wiring.starter.start();
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

describe("createPlayWiring — hız limitleri (429)", () => {
  it("başlatma 429 ile reddedilirse beklenecek saniye okunur; başka başarısızlıkta ve başarıda null", async () => {
    const limited = createWiringHarness({
      fetchGame: async () => ({ ok: false, unauthorized: false, retryAfterSeconds: 17 }),
    });
    await limited.wiring.starter.start();
    expect(limited.state.phase).toBe("error");
    expect(limited.wiring.startRateLimitSeconds).toBe(17);

    const failing = createWiringHarness({
      fetchGame: async () => ({ ok: false, unauthorized: false }),
    });
    await failing.wiring.starter.start();
    expect(failing.wiring.startRateLimitSeconds).toBeNull();

    const ok = createWiringHarness();
    await ok.wiring.starter.start();
    expect(ok.wiring.startRateLimitSeconds).toBeNull();
  });

  it("bitirme 429 ile reddedilirse FinishState süreyi taşır; mesaj onu söyler, tekrar temizler", async () => {
    let attempt = 0;
    const submitFinish = vi.fn(async (): Promise<SubmitFinishResult> => {
      attempt += 1;
      return attempt === 1
        ? { ok: false, reason: "http", status: 429, retryAfterSeconds: 30 }
        : { ok: true, result: SAMPLE_FINISH };
    });
    const h = createWiringHarness({ submitFinish, now: () => 10_000 });
    await h.wiring.starter.start();

    await h.wiring.finishGame("manual");

    expect(h.state.finishState.failed).toBe(true);
    expect(h.state.finishState.retryAfterSeconds).toBe(30);
    expect(finishFailureMessage(h.state.finishState)).toBe(
      "Çok hızlı gittin. 30 saniye sonra tekrar dene.",
    );

    // Elle tekrar başarılı olur: süre temizlenir, genel mesaja dönülür.
    await h.wiring.finishGame("manual");
    expect(h.state.finishState.failed).toBe(false);
    expect(h.state.finishState.retryAfterSeconds).toBeNull();
    expect(finishFailureMessage(h.state.finishState)).toBe("Oyun bitirilemedi.");
  });
});

describe("finishFailureMessage", () => {
  it("429'da beklenecek süreyi, başka başarısızlıkta genel cümleyi söyler", () => {
    expect(finishFailureMessage({ busy: false, failed: true, retryAfterSeconds: 30 })).toBe(
      "Çok hızlı gittin. 30 saniye sonra tekrar dene.",
    );
    expect(finishFailureMessage({ busy: false, failed: true, retryAfterSeconds: null })).toBe(
      "Oyun bitirilemedi.",
    );
  });
});
