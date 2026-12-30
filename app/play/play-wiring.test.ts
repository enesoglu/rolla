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

const SAMPLE_FINISH: FinishResult = {
  correctCount: 1,
  wrongCount: 1,
  passCount: 0,
  answerKey: [SAMPLE_ITEM],
};

function createWiringHarness(options: {
  fetchGame?: () => ReturnType<PlayWiringDeps["fetchGame"]>;
  fetchRunningGame?: PlayWiringDeps["fetchRunningGame"];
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
    fetchRunningGame: options.fetchRunningGame ?? (async () => ({ ok: true, game: null })),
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
  it("computes seconds from the client clock and clamps to 0..300", () => {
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

  it("applies the result normally while the game is still live", () => {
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

  it("swallows a late result from an old answer after the game ends: ring, letter, text, error, sound and finish stay untouched", () => {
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

  it("still forwards submit in all cases: the request was already sent", () => {
    const actions = makeActions();
    const guarded = guardResolveActions(actions, () => false);
    const request: SubmitAnswerRequest = { sessionId: 10, questionId: 1, answer: "elma" };

    void guarded.submit(request);

    expect(actions.submit).toHaveBeenCalledWith(request);
  });
});

describe("createPlayWiring — production flow: in-flight answer", () => {
  it("if timer expires while an answer is in flight and 'Play again' starts, the old answer changes nothing: no sound, no state, no focus return", async () => {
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

    // Game 1 starts; timer expires while an answer is in flight
    await h.wiring.starter.start();
    expect(h.state.phase).toBe("playing");
    expect(h.state.selectedLetter).toBe("a");

    const lateAnswer = h.wiring.resolveCurrent("elma", h.state.ring);
    expect(submitAnswer).toHaveBeenCalledTimes(1);

    clock = 10_000 + GAME_DURATION_MS;
    await h.wiring.handleTick();
    expect(h.state.phase).toBe("finished");

    // "Play again": new game, new letter
    await h.wiring.starter.start();
    expect(h.state.phase).toBe("playing");
    expect(h.state.selectedLetter).toBe("ç");
    const freshRing = { ...h.state.ring };

    // Old game's answer returns NOW
    releaseAnswer({ ok: true, outcome: "correct" });
    await expect(lateAnswer).resolves.toBe(false);

    expect(h.playOutcomeSound).not.toHaveBeenCalled();
    expect(h.state.ring).toEqual(freshRing);
    expect(h.state.selectedLetter).toBe("ç");
    expect(h.state.answerText).toBe("");
    expect(h.state.errorMessage).toBeNull();
  });

  it("an answer arriving after the results screen is shown is also ignored (even with the same session)", async () => {
    let releaseAnswer!: (result: SubmitResult) => void;
    const submitAnswer = vi.fn(
      () => new Promise<SubmitResult>((resolve) => {
        releaseAnswer = resolve;
      }),
    );
    const h = createWiringHarness({ submitAnswer, now: () => 10_000 });

    await h.wiring.starter.start();
    const lateAnswer = h.wiring.resolveCurrent("elma", h.state.ring);

    // Player finished the game manually, results are shown
    await h.wiring.finishGame("manual");
    expect(h.state.phase).toBe("finished");

    releaseAnswer({ ok: true, outcome: "correct" });
    await expect(lateAnswer).resolves.toBe(false);
    expect(h.playOutcomeSound).not.toHaveBeenCalled();
  });

  it("a late answer arriving after unmount is ignored as well", async () => {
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

  it("while the game is live, answer applies normally and focus can return", async () => {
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

describe("createPlayWiring — answer arriving before screen catches up", () => {
  it("PlayClient passes this factory's handler with the currently rendered ring to the form", () => {
    const source = readFileSync(join(__dirname, "play-client.tsx"), "utf8");
    expect(source).toContain("onResolve: wiring.answerHandler(ring),");
    expect(source).not.toMatch(/resolveCurrent\(/);
  });

  it("if the last remaining question is passed and stays on the same letter, a second Enter sends no request", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "passed" }));
    const h = createWiringHarness({ submitAnswer });
    await h.wiring.starter.start();
    // Only "a" remains: passing cycles back to "a".
    for (const letter of Object.keys(h.state.ring)) {
      if (letter !== "a") h.state.ring[letter] = "correct";
    }
    const shownRing = h.state.ring;

    await h.wiring.resolveCurrent("", shownRing);
    expect(h.state.selectedLetter).toBe("a");
    await expect(h.wiring.resolveCurrent("eski metin", shownRing)).resolves.toBe(true);

    expect(submitAnswer).toHaveBeenCalledTimes(1);
  });

  it("old game's handler sends no request when a new game starts on the same letter", async () => {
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

  it("if the letter advanced while the form still shows the old one, a second Enter sends no request", async () => {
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

  it("no answer is sent if the game ended while the form is still on screen", async () => {
    const submitAnswer = vi.fn(async (): Promise<SubmitResult> => ({ ok: true, outcome: "correct" }));
    const h = createWiringHarness({ submitAnswer });
    await h.wiring.starter.start();
    await h.wiring.finishGame("manual");

    await expect(h.wiring.resolveCurrent("elma", h.state.ring)).resolves.toBe(false);

    expect(submitAnswer).not.toHaveBeenCalled();
    expect(h.playOutcomeSound).not.toHaveBeenCalled();
  });

  it("through AnswerForm: when timer expires and a new game starts, a late answer does not steal focus from the new box", async () => {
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

    // Handler PlayClient passes to the form: `wiring.answerHandler(ring)`.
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
    // New game's input mounts onto the same ref.
    const newFocus = vi.fn();
    inputRef.current = { focus: newFocus } as unknown as HTMLInputElement;
    releaseAnswer({ ok: true, outcome: "correct" });
    await submitted;

    expect(focus).toHaveBeenCalledTimes(1);
    expect(newFocus).not.toHaveBeenCalled();
    expect(h.state.selectedLetter).toBe("ç");
  });
});

describe("createPlayWiring — end timestamp and displayed duration", () => {
  it("time stops when the player finishes rather than waiting for the response; manual retry preserves first timestamp", async () => {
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

    // Player finishes at 120 s; request fails, game continues
    clock = 130_000;
    await h.wiring.finishGame("manual");
    expect(h.state.finishState.failed).toBe(true);
    expect(h.state.phase).toBe("playing");

    // Manual retry comes at 180 s: displayed duration uses the FIRST finish time
    clock = 190_000;
    await h.wiring.finishGame("manual");
    expect(h.state.phase).toBe("finished");
    expect(h.state.elapsedSeconds).toBe(120);
  });

  it("if another letter is answered after a failed finish, the end timestamp is refreshed", async () => {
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

    // Player answers another letter: game continues, saved end timestamp cleared
    clock = 150_000;
    await h.wiring.resolveCurrent("yanlış cevap", h.state.ring);
    expect(h.state.selectedLetter).toBe("b");

    clock = 190_000;
    await h.wiring.finishGame("manual");
    expect(h.state.elapsedSeconds).toBe(180);
  });

  it("an answer returning while finish is in flight does not alter displayed duration", async () => {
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

  it("an answer returning while finish is in flight does not clear the retry timestamp if that finish fails", async () => {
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

  it("auto-finish when clock expires uses the exact expiry timestamp", async () => {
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

  it("targets firstOption on open, trigger on cancel, thanks on submit", () => {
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

  it("produces no targets when state has not changed", () => {
    expect(reportFocusTargets({}, {})).toEqual([]);
    expect(reportFocusTargets({ 7: row({ open: true }) }, { 7: row({ open: true }) })).toEqual([]);
    expect(reportFocusTargets({ 7: row({ done: true }) }, { 7: row({ done: true }) })).toEqual([]);
  });
});

describe("createPlayWiring — report focus transitions", () => {
  const row = (patch: Partial<RowReportState>): RowReportState => ({
    ...INITIAL_ROW_REPORT_STATE,
    ...patch,
  });

  it.each([false, true])("focuses a surviving control if the row disappeared (submitted=%s)", (submitted) => {
    const { wiring } = createWiringHarness();
    const focus = vi.fn();
    const next: Record<number, RowReportState> = submitted ? { 1: row({ done: true }) } : {};
    wiring.syncReportsFocus({ 1: row({ open: true }) });
    wiring.syncReportsFocus(next, { focus } as unknown as HTMLElement);
    expect(focus).toHaveBeenCalledOnce();
  });

  it("focuses first radio on open, report button on cancel, thank-you text on submit", () => {
    const h = createWiringHarness();
    const questionId = 1;

    // The factory's registry always returns object refs (narrowed here because
    // the type contract for ResultsScreen allows `Ref | undefined`).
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

    // Open
    h.wiring.syncReportsFocus({ [questionId]: row({ open: true }) });
    expect(firstOption.focus).toHaveBeenCalledTimes(1);
    expect(trigger.focus).not.toHaveBeenCalled();

    // Cancel
    h.wiring.syncReportsFocus({});
    expect(trigger.focus).toHaveBeenCalledTimes(1);

    // Reopen and submit
    h.wiring.syncReportsFocus({ [questionId]: row({ open: true, type: "bad_clue" }) });
    h.wiring.syncReportsFocus({ [questionId]: row({ done: true }) });
    expect(firstOption.focus).toHaveBeenCalledTimes(2);
    expect(thanks.focus).toHaveBeenCalledTimes(1);
  });
});

describe("createPlayWiring — 401 on game start", () => {
  it("calls onUnauthorized when start is rejected with 401 (PlayClient redirects to /login)", async () => {
    const h = createWiringHarness({
      fetchGame: async () => ({ ok: false, unauthorized: true }),
    });
    await h.wiring.starter.start();
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

describe("createPlayWiring — rate limits (429)", () => {
  it("reads wait seconds when start is rejected with 429; null on other failures and success", async () => {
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

  it("FinishState carries wait seconds when finish gets 429; message reports it and retry clears it", async () => {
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

    // Manual retry succeeds: wait seconds cleared, returns to generic message.
    await h.wiring.finishGame("manual");
    expect(h.state.finishState.failed).toBe(false);
    expect(h.state.finishState.retryAfterSeconds).toBeNull();
    expect(finishFailureMessage(h.state.finishState)).toBe("Oyun bitirilemedi.");
  });
});

describe("finishFailureMessage", () => {
  it("states wait seconds on 429 and generic copy on any other failure", () => {
    expect(finishFailureMessage({ busy: false, failed: true, retryAfterSeconds: 30 })).toBe(
      "Çok hızlı gittin. 30 saniye sonra tekrar dene.",
    );
    expect(finishFailureMessage({ busy: false, failed: true, retryAfterSeconds: null })).toBe(
      "Oyun bitirilemedi.",
    );
  });
});

describe("createPlayWiring — visual answer feedback and playing in order", () => {
  it("emits answer feedback on correct/wrong and clears on pass", async () => {
    const outcomes: SubmitResult[] = [
      { ok: true, outcome: "correct" },
      { ok: true, outcome: "passed" },
    ];
    const feedback = vi.fn();
    let ring: RingState = {};
    let selectedLetter: string | null = null;
    const noop = () => {};
    const wiring = createPlayWiring({
      fetchGame: async () => ({ ok: true, game: GAME_ONE }),
      fetchRunningGame: async () => ({ ok: true, game: null }),
      submitAnswer: async () => outcomes.shift()!,
      submitFinish: async () => ({ ok: true, result: SAMPLE_FINISH }),
      playOutcomeSound: noop,
      onAnswerFeedback: feedback,
      onUnauthorized: noop,
      setPhase: noop,
      setSessionId: noop,
      setQuestionsByLetter: noop,
      setRing: (next) => {
        ring = next;
      },
      setSelectedLetter: (next) => {
        selectedLetter = next;
      },
      setAnswerText: noop,
      setErrorMessage: noop,
      setStartedAt: noop,
      setNow: noop,
      setPending: noop,
      setFinishResult: noop,
      setElapsedSeconds: noop,
      setFinishState: noop,
      setReports: noop,
      setStarting: noop,
    });

    await wiring.starter.start();
    await wiring.resolveCurrent("elma", ring);
    expect(feedback).toHaveBeenLastCalledWith({
      letter: "a",
      clue: "İlk harf ipucu",
      typedAnswer: "elma",
      outcome: "correct",
      nextLetter: "b",
    });

    await wiring.resolveCurrent("", ring);
    expect(feedback).toHaveBeenLastCalledWith(null);
    expect(selectedLetter).toBe("b");
  });

  it("brings passed letters round again in order once the last letter is done", async () => {
    const outcomes = ["passed", "passed", "correct", "wrong"] as const;
    let call = 0;
    const h = createWiringHarness({
      submitAnswer: async () => ({ ok: true, outcome: outcomes[call++] }),
    });
    await h.wiring.starter.start();

    await h.wiring.resolveCurrent("", h.state.ring);
    expect(h.state.selectedLetter).toBe("b");
    expect(h.state.ring).toEqual({ a: "passed", b: "active" });

    await h.wiring.resolveCurrent("", h.state.ring);
    expect(h.state.selectedLetter).toBe("a");
    expect(h.state.ring).toEqual({ a: "active-passed", b: "passed" });

    await h.wiring.resolveCurrent("elma", h.state.ring);
    expect(h.state.selectedLetter).toBe("b");
    expect(h.state.ring).toEqual({ a: "correct", b: "active-passed" });
  });

  it("showReady and beginCountdown start neither a game nor the clock", () => {
    const fetchGame = vi.fn(async () => ({ ok: true as const, game: GAME_ONE }));
    const h = createWiringHarness({ fetchGame });

    h.wiring.showReady();
    expect(h.state.phase).toBe("ready");
    h.wiring.beginCountdown();
    expect(h.state.phase).toBe("countdown");
    expect(fetchGame).not.toHaveBeenCalled();
    expect(h.state.startedAt).toBeNull();
  });

  it("finishes a resumed game that has no letter left to answer", async () => {
    const h = createWiringHarness({
      fetchRunningGame: async () => ({
        ok: true,
        game: {
          sessionId: 10,
          elapsedMs: 1_000,
          lastLetter: "a",
          questions: [{ questionId: 1, letter: "a", clue: "c", outcome: "correct" }],
        },
      }),
    });
    await h.wiring.starter.open();
    await vi.waitFor(() => expect(h.state.phase).toBe("finished"));
    expect(h.state.finishResult).toEqual(SAMPLE_FINISH);
  });
});
