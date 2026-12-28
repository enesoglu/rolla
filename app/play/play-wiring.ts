/**
 * ALL client wiring logic for the play page: starting, answering, finishing,
 * report focus management. PlayClient uses hooks so it cannot run in plain
 * tests; this factory is the single hook-free piece and PlayClient and tests
 * share the SAME instances — PlayClient cannot bypass any guard here.
 *
 * Read/write sync: the factory is instantiated once and keeps live values in
 * its own mirrors (each wrapped setter writes the mirror first, then React
 * state); in tests, the mirrors feed plain variables.
 */
import { ALPHABETS } from "../../lib/alphabet";
import { GAME_DURATION_MS, isExpired } from "../../lib/countdown";
import {
  createFinishFlow,
  type FinishActions,
  type FinishFlow,
  type FinishState,
  type FinishTrigger,
} from "../../lib/finish-flow";
import type { AnswerOutcome } from "../../lib/submit-answer";
import type { FinishResult } from "../../lib/submit-finish";
import { rateLimitedMessage, resolveAnswer, type ResolveActions } from "../../lib/resolve-answer";
import type { RingState } from "../../lib/ring";
import { createSingleFlight, type SingleFlight } from "../../lib/single-flight";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import type { AnswerFeedback } from "./answer-form";
import {
  clearGameState,
  createGameStarter,
  type GameStarter,
  type PlayPhase,
  type QuestionInfo,
  type ResumeGameResult,
  type StartGameResult,
} from "./game-start";
import { INITIAL_ROW_REPORT_STATE, type RowReportState } from "./report-controls";
import { createReportManager, type ReportManager } from "./report-manager";
import type { ReportRowRefs } from "./results-screen";

const GAME_DURATION_SECONDS = GAME_DURATION_MS / 1000;

/**
 * Message shown when finishing the game fails: wait seconds on 429, generic
 * copy otherwise. For 401 see lib/finish-flow.ts header.
 */
export function finishFailureMessage(
  state: FinishState,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return state.retryAfterSeconds !== null
    ? rateLimitedMessage(state.retryAfterSeconds, locale)
    : TEXTS[locale].game.finishFailed;
}

/**
 * Computes elapsed play seconds from the client clock, clamped to 0..300 s.
 * The server does not send a duration, so the client clock is the sole source.
 */
export function resolveElapsedSeconds(
  startedAt: number | null,
  finishedAt: number,
): number {
  const raw = startedAt !== null ? (finishedAt - startedAt) / 1000 : 0;
  return Math.min(GAME_DURATION_SECONDS, Math.max(0, Math.round(raw)));
}

/**
 * If the game can change while an answer is in flight (time expires, "Play
 * again" opens a new game, results appear), a late response from the old game
 * must change nothing: `submit` always goes out (already sent), while every
 * result-applying callback runs only if the game this answer belongs to is
 * still live.
 */
export function guardResolveActions(
  actions: ResolveActions,
  isGameLive: () => boolean,
): ResolveActions {
  function onlyIfLive<A extends unknown[]>(apply: (...args: A) => void) {
    return (...args: A) => {
      if (isGameLive()) apply(...args);
    };
  }

  return {
    submit: actions.submit,
    playOutcome: onlyIfLive(actions.playOutcome),
    setRing: onlyIfLive(actions.setRing),
    setSelectedLetter: onlyIfLive(actions.setSelectedLetter),
    setAnswerText: onlyIfLive(actions.setAnswerText),
    setError: onlyIfLive(actions.setError),
    finishGame: onlyIfLive(actions.finishGame),
  };
}

/**
 * Focus transitions for a report row: opening focuses the first option,
 * cancelling focuses the report trigger button, submitting focuses the thank-you text.
 */
export type ReportFocusPart = "firstOption" | "trigger" | "thanks";

export function reportFocusTargets(
  prev: Record<number, RowReportState>,
  next: Record<number, RowReportState>,
): { questionId: number; part: ReportFocusPart }[] {
  const targets: { questionId: number; part: ReportFocusPart }[] = [];
  for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const questionId = Number(id);
    const before = prev[questionId] ?? INITIAL_ROW_REPORT_STATE;
    const after = next[questionId] ?? INITIAL_ROW_REPORT_STATE;
    if (!before.open && after.open && !after.done) {
      targets.push({ questionId, part: "firstOption" });
    }
    if (before.open && !after.open && !before.done && !after.done) {
      targets.push({ questionId, part: "trigger" });
    }
    if (!before.done && after.done) {
      targets.push({ questionId, part: "thanks" });
    }
  }
  return targets;
}

export type PlayWiringDeps = {
  /**
   * Game locale; defaults to Turkish. Drives ring order and error copy.
   * `fetchGame` carries its own locale on start (PlayClient passes the same value).
   */
  locale?: Locale;
  /** New game request (see game-start.ts `fetchNewGame`). */
  fetchGame: () => Promise<StartGameResult>;
  /** Looks for a game left running (see game-start.ts `fetchRunningGame`). */
  fetchRunningGame: () => Promise<ResumeGameResult>;
  /** Answer/pass request (see lib/submit-answer.ts). */
  submitAnswer: ResolveActions["submit"];
  /** Finish game request (see lib/submit-finish.ts). */
  submitFinish: FinishActions["submit"];
  /** Outcome sound ONLY on successful answer (see lib/resolve-answer.ts contract). */
  playOutcomeSound: (outcome: AnswerOutcome) => void;
  /** Visual right/wrong answer confirmation shown briefly without sound. */
  onAnswerFeedback?: (feedback: AnswerFeedback | null) => void;
  /** Client clock; tests inject a fake clock. */
  now?: () => number;
  /** Whether the page is still mounted; late answers are ignored after unmount. */
  isMounted?: () => boolean;
  /** 401 on game start: redirect to /login. */
  onUnauthorized: () => void;

  // React state setters. Since wiring reads live values, each setter is
  // wrapped: mirror first, then React state.
  setPhase: (phase: PlayPhase) => void;
  setSessionId: (id: number | null) => void;
  setQuestionsByLetter: (map: Map<string, QuestionInfo>) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setAnswerText: (text: string) => void;
  setErrorMessage: (message: string | null) => void;
  setStartedAt: (ts: number | null) => void;
  setNow: (ts: number) => void;
  setPending: (busy: boolean) => void;
  setFinishResult: (result: FinishResult | null) => void;
  setElapsedSeconds: (seconds: number) => void;
  setFinishState: (state: FinishState) => void;
  setReports: (reports: Record<number, RowReportState>) => void;
  setStarting: (busy: boolean) => void;
};

export type PlayWiring = {
  starter: GameStarter;
  reportManager: ReportManager;
  /** Focus targets for result rows (passed to ResultsScreen). */
  reportRowRefs: ReportRowRefs;
  /** Current game's answer lock; fresh instance per new game. */
  readonly answerFlight: SingleFlight;
  /**
   * Wait seconds if the last game start was rejected with 429; null on other
   * failures or success. StartErrorScreen reads this.
   */
  readonly startRateLimitSeconds: number | null;
  /**
   * Form answer handler; PlayClient passes this to AnswerForm. `shownRing` is
   * the ring currently rendered on screen.
   */
  answerHandler(shownRing: RingState): (answer: string) => Promise<boolean>;
  /**
   * Resolves the answer. Returning `true` means the game this answer belongs
   * to is still live (focus can return). `false` means the game ended or
   * restarted — a late answer mutates nothing and AnswerForm does NOT return focus.
   */
  resolveCurrent(answer: string, shownRing: RingState): Promise<boolean>;
  finishGame(trigger?: FinishTrigger): Promise<void>;
  /** Shows the rules and the Start button; nothing runs yet. */
  showReady(): void;
  /** Start pressed: 3-2-1. The client calls `starter.start()` when it ends. */
  beginCountdown(): void;
  /** Timer tick: advances the clock and auto-finishes if expired. */
  handleTick(): Promise<void>;
  /** Called when reports change: applies focus transitions. */
  syncReportsFocus(next: Record<number, RowReportState>, fallback?: HTMLElement | null): void;
};

export function createPlayWiring(deps: PlayWiringDeps): PlayWiring {
  const locale = deps.locale ?? DEFAULT_LOCALE;
  const alphabet = ALPHABETS[locale];
  const now = deps.now ?? Date.now;
  const isMounted = deps.isMounted ?? (() => true);

  // Mirrors: since the factory is instantiated once, live values live here.
  let sessionId: number | null = null;
  let questionsByLetter = new Map<string, QuestionInfo>();
  let ring: RingState = {};
  let selectedLetter: string | null = null;
  let startedAt: number | null = null;
  let reports: Record<number, RowReportState> = {};

  function setSessionIdW(id: number | null) {
    sessionId = id;
    deps.setSessionId(id);
  }
  function setQuestionsByLetterW(map: Map<string, QuestionInfo>) {
    questionsByLetter = map;
    deps.setQuestionsByLetter(map);
  }
  function setRingW(next: RingState) {
    ring = next;
    deps.setRing(next);
  }
  function setSelectedLetterW(letter: string | null) {
    selectedLetter = letter;
    deps.setSelectedLetter(letter);
  }
  function setStartedAtW(ts: number | null) {
    startedAt = ts;
    deps.setStartedAt(ts);
  }
  function setReportsW(next: Record<number, RowReportState>) {
    reports = next;
    deps.setReports(next);
  }

  let gameToken: object | null = null;
  function setPhaseTracked(next: PlayPhase) {
    gameToken = next === "playing" ? {} : null;
    deps.setPhase(next);
  }

  let endedAt: number | null = null;
  let finishInFlight = false;

  let finishFlow: FinishFlow = createFinishFlow(deps.setFinishState);

  let answerFlight: SingleFlight | null = null;
  function freshAnswerFlight(): SingleFlight {
    const flight: SingleFlight = createSingleFlight((busy) => {
      if (answerFlight === flight) deps.setPending(busy);
    });
    return flight;
  }
  answerFlight = freshAnswerFlight();

  const reportManager = createReportManager({
    getSessionId: () => sessionId,
    getReports: () => reports,
    updateReports: (updater) => setReportsW(updater(reports)),
  });

  type RowNodeRefs = {
    trigger: { current: HTMLButtonElement | null };
    firstOption: { current: HTMLInputElement | null };
    thanks: { current: HTMLParagraphElement | null };
  };
  const reportRowNodes = new Map<number, RowNodeRefs>();
  function rowNodes(questionId: number): RowNodeRefs {
    let nodes = reportRowNodes.get(questionId);
    if (!nodes) {
      nodes = {
        trigger: { current: null },
        firstOption: { current: null },
        thanks: { current: null },
      };
      reportRowNodes.set(questionId, nodes);
    }
    return nodes;
  }
  const reportRowRefs: ReportRowRefs = {
    trigger: (questionId) => rowNodes(questionId).trigger,
    firstOption: (questionId) => rowNodes(questionId).firstOption,
    thanks: (questionId) => rowNodes(questionId).thanks,
  };
  let lastSeenReports: Record<number, RowReportState> = {};
  function syncReportsFocus(next: Record<number, RowReportState>, fallback?: HTMLElement | null) {
    const targets = reportFocusTargets(lastSeenReports, next);
    lastSeenReports = next;
    // When switching directly between panels, focus the newly opened panel.
    const target = targets.find(({ part }) => part === "firstOption") ?? targets[0];
    if (target) (rowNodes(target.questionId)[target.part].current ?? fallback)?.focus();
  }

  function finishGame(trigger: FinishTrigger = "manual") {
    const finishedAt = endedAt ?? now();
    endedAt = finishedAt;
    finishInFlight = true;
    return finishFlow
      .run(trigger, sessionId, {
        submit: deps.submitFinish,
        onFinished: (data) => {
          deps.onAnswerFeedback?.(null);
          deps.setElapsedSeconds(resolveElapsedSeconds(startedAt, finishedAt));
          deps.setFinishResult(data);
          setPhaseTracked("finished");
        },
      })
      .finally(() => {
        finishInFlight = false;
      });
  }

  async function resolveCurrent(answer: string, shownRing: RingState) {
    const token = gameToken;
    if (token === null) return false;
    const isGameLive = () => isMounted() && gameToken === token;
    if (shownRing !== ring) return isGameLive();

    const answeredLetter = selectedLetter;
    const answeredClue = answeredLetter ? (questionsByLetter.get(answeredLetter)?.clue ?? "") : "";
    let resolvedOutcome: AnswerOutcome | null = null;

    await resolveAnswer(
      {
        sessionId,
        selectedLetter,
        ring,
        alphabet,
        locale,
        questionIdForLetter: (letter) => questionsByLetter.get(letter)?.questionId,
      },
      guardResolveActions(
        {
          submit: deps.submitAnswer,
          playOutcome: (outcome) => {
            resolvedOutcome = outcome;
            deps.playOutcomeSound(outcome);
          },
          setRing: (next) => {
            if (!finishInFlight) endedAt = null;
            setRingW(next);
          },
          setSelectedLetter: setSelectedLetterW,
          setAnswerText: deps.setAnswerText,
          setError: deps.setErrorMessage,
          finishGame: () => void finishGame("manual"),
        },
        isGameLive,
      ),
      answer,
    );

    if (
      isGameLive() &&
      answeredLetter &&
      (resolvedOutcome === "correct" || resolvedOutcome === "wrong")
    ) {
      deps.onAnswerFeedback?.({
        letter: answeredLetter,
        clue: answeredClue,
        typedAnswer: answer.trim(),
        outcome: resolvedOutcome,
        nextLetter: selectedLetter,
      });
    } else if (isGameLive() && resolvedOutcome === "passed") {
      deps.onAnswerFeedback?.(null);
    }

    return isGameLive();
  }

  function handleTick() {
    const tick = now();
    deps.setNow(tick);
    if (startedAt !== null && isExpired(startedAt, GAME_DURATION_MS, tick)) {
      return finishGame("auto");
    }
    return Promise.resolve();
  }

  let startRateLimitSeconds: number | null = null;
  async function tracked<T extends StartGameResult | ResumeGameResult>(request: () => Promise<T>) {
    const result = await request();
    startRateLimitSeconds = result.ok ? null : (result.retryAfterSeconds ?? null);
    return result;
  }

  const starter = createGameStarter(
    {
      alphabet,
      isMounted,
      now,
      fetchGame: () => tracked(deps.fetchGame),
      fetchRunningGame: () => tracked(deps.fetchRunningGame),
      onNothingLeft: () => void finishGame("manual"),
      onUnauthorized: deps.onUnauthorized,
      resetForNewGame: () => {
        endedAt = null;
        deps.onAnswerFeedback?.(null);
        clearGameState({
          setSessionId: setSessionIdW,
          setQuestionsByLetter: setQuestionsByLetterW,
          setRing: setRingW,
          setSelectedLetter: setSelectedLetterW,
          setAnswerText: deps.setAnswerText,
          setErrorMessage: deps.setErrorMessage,
          setStartedAt: setStartedAtW,
          setFinishResult: deps.setFinishResult,
          setElapsedSeconds: deps.setElapsedSeconds,
          setFinishState: deps.setFinishState,
          resetFinishFlow: () => {
            finishFlow = createFinishFlow(deps.setFinishState);
          },
          resetAnswerFlight: () => {
            answerFlight = freshAnswerFlight();
            deps.setPending(false);
          },
          setReports: setReportsW,
          resetReportManager: () => reportManager.reset(),
        });
      },
      setPhase: setPhaseTracked,
      setSessionId: setSessionIdW,
      setQuestionsByLetter: setQuestionsByLetterW,
      setRing: setRingW,
      setSelectedLetter: setSelectedLetterW,
      setStartedAt: setStartedAtW,
      setNow: deps.setNow,
    },
    deps.setStarting,
  );

  return {
    starter,
    reportManager,
    reportRowRefs,
    get answerFlight() {
      return answerFlight!;
    },
    get startRateLimitSeconds() {
      return startRateLimitSeconds;
    },
    resolveCurrent,
    answerHandler: (shownRing) => (answer) => resolveCurrent(answer, shownRing),
    finishGame,
    showReady: () => setPhaseTracked("ready"),
    beginCountdown: () => setPhaseTracked("countdown"),
    handleTick,
    syncReportsFocus,
  };
}
