/**
 * Game start flow: send the request, write the result to phase and game state.
 * PlayClient uses hooks so it cannot run in plain tests; the flow lives here
 * with state setters injected via `actions` (see lib/resolve-answer.ts).
 */
import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import type { FinishState } from "../../lib/finish-flow";
import { postJson, type RequestOptions } from "../../lib/post-json";
import { createRing, markOutcome, pickNextLetter, selectLetter, type RingState } from "../../lib/ring";
import { createSingleFlight } from "../../lib/single-flight";
import type { FinishResult } from "../../lib/submit-finish";
import { DEFAULT_LOCALE, type Locale } from "../../lib/texts";
import type { RowReportState } from "./report-controls";

/**
 * `loading` -> `ready` (rules and Start) -> `countdown` (3-2-1) -> `loading` ->
 * `playing` -> `finished`. A game that was left running skips straight to `playing`.
 */
export type PlayPhase = "loading" | "ready" | "countdown" | "playing" | "finished" | "error";
export type GameQuestion = { questionId: number; letter: string; clue: string };
export type QuestionInfo = { questionId: number; clue: string };
export type StartedGame = { sessionId: number; questions: GameQuestion[] };
/** A game left without finishing: what was already answered and the time used so far. */
export type ResumedGame = {
  sessionId: number;
  elapsedMs: number;
  lastLetter: string | null;
  questions: (GameQuestion & { outcome: ResumedOutcome })[];
};
type ResumedOutcome = "correct" | "wrong" | "passed" | "unanswered";
export type ResumeGameResult =
  | { ok: true; game: ResumedGame | null }
  | { ok: false; unauthorized: boolean; retryAfterSeconds?: number };
export type StartGameResult =
  | { ok: true; game: StartedGame }
  | { ok: false; unauthorized: boolean; retryAfterSeconds?: number };

function parseStartedGame(json: unknown): StartedGame | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const { sessionId, questions } = json as Record<string, unknown>;
  if (typeof sessionId !== "number" || !Number.isFinite(sessionId)) return null;
  if (!Array.isArray(questions)) return null;
  for (const q of questions) {
    if (
      typeof q !== "object" ||
      q === null ||
      typeof (q as Record<string, unknown>).questionId !== "number" ||
      typeof (q as Record<string, unknown>).letter !== "string" ||
      typeof (q as Record<string, unknown>).clue !== "string"
    ) {
      return null;
    }
  }
  return { sessionId, questions: questions as GameQuestion[] };
}

/**
 * New game request. Uses the SAME error path as answer and finish requests
 * (see lib/post-json.ts): network error, 10 s timeout, malformed body and
 * non-OK HTTP collapse to a single result without throwing. 401 is flagged
 * separately so the client can redirect to `/login` instead of showing the error
 * screen; on 429 the server's wait time is carried along. `locale` selects the
 * question pool; "Play again" uses the same locale.
 */
export async function fetchNewGame(
  fetchImpl: typeof fetch = fetch,
  options: Omit<RequestOptions, "fetchImpl"> = {},
  locale: Locale = DEFAULT_LOCALE,
): Promise<StartGameResult> {
  const result = await postJson("/api/game", { locale }, parseStartedGame, {
    ...options,
    fetchImpl,
  });
  if (result.ok) {
    return { ok: true, game: result.value };
  }
  return {
    ok: false,
    unauthorized: result.status === 401,
    ...(result.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: result.retryAfterSeconds }
      : {}),
  };
}

const RESUMED_OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed", "unanswered"];

function parseResumedGame(json: unknown): { game: ResumedGame | null } | null {
  const game = (json as { game?: unknown } | null)?.game;
  if (game === null) return { game: null };
  const started = parseStartedGame(game);
  if (!started) return null;
  const { elapsedMs, lastLetter } = game as Record<string, unknown>;
  if (typeof elapsedMs !== "number" || !Number.isFinite(elapsedMs)) return null;
  if (lastLetter !== null && typeof lastLetter !== "string") return null;
  const questions = started.questions as ResumedGame["questions"];
  if (!questions.every((q) => RESUMED_OUTCOMES.includes(q.outcome))) return null;
  return { game: { sessionId: started.sessionId, elapsedMs, lastLetter, questions } };
}

/** Asks the server for a running game in this locale (app/api/game/route.ts GET). */
export async function fetchRunningGame(
  fetchImpl: typeof fetch = fetch,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ResumeGameResult> {
  const result = await postJson(`/api/game?locale=${locale}`, null, parseResumedGame, {
    fetchImpl,
    method: "GET",
  });
  if (result.ok) return { ok: true, game: result.value.game };
  return {
    ok: false,
    unauthorized: result.status === 401,
    ...(result.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: result.retryAfterSeconds }
      : {}),
  };
}

/** PlayClient's new-game fetcher: game locale stays fixed across "Play again". */
export function fetchGameFor(locale: Locale): () => Promise<StartGameResult> {
  return () => fetchNewGame(undefined, {}, locale);
}

export type ClearableGameSetters = {
  setSessionId: (id: number | null) => void;
  setQuestionsByLetter: (map: Map<string, QuestionInfo>) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setAnswerText: (text: string) => void;
  setErrorMessage: (message: string | null) => void;
  setStartedAt: (ts: number | null) => void;
  setFinishResult: (result: FinishResult | null) => void;
  setElapsedSeconds: (seconds: number) => void;
  setFinishState: (state: FinishState) => void;
  resetFinishFlow: () => void;
  resetAnswerFlight: () => void;
  setReports: (reports: Record<number, RowReportState>) => void;
  resetReportManager: () => void;
};

/**
 * Clears all state left over from a previous game when starting a new one:
 * ring, selected letter, answer text, errors, timer, finish & answer flows,
 * and all open/filled report forms.
 */
export function clearGameState(s: ClearableGameSetters): void {
  s.resetFinishFlow();
  s.resetAnswerFlight();
  s.setFinishState({ busy: false, failed: false, retryAfterSeconds: null });
  s.setFinishResult(null);
  s.setElapsedSeconds(0);
  s.resetReportManager();
  s.setReports({});
  s.setSessionId(null);
  s.setQuestionsByLetter(new Map());
  s.setRing({});
  s.setSelectedLetter(null);
  s.setAnswerText("");
  s.setErrorMessage(null);
  s.setStartedAt(null);
}

export type GameStartActions = {
  alphabet?: readonly string[];
  now?: () => number;
  isMounted?: () => boolean;
  fetchGame: () => Promise<StartGameResult>;
  /** Looks for a game that was left running. */
  fetchRunningGame: () => Promise<ResumeGameResult>;
  /** The resumed game has no letter left: only finishing it is missing. */
  onNothingLeft: () => void;
  onUnauthorized: () => void;
  resetForNewGame: () => void;
  setPhase: (phase: PlayPhase) => void;
  setSessionId: (id: number | null) => void;
  setQuestionsByLetter: (map: Map<string, QuestionInfo>) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setStartedAt: (ts: number | null) => void;
  setNow: (ts: number) => void;
};

export type GameStarter = {
  readonly busy: boolean;
  /** Page opened or start failed: go back into a running game, otherwise show the ready screen. */
  open: () => Promise<void>;
  /** Deals a new game; the clock starts when the questions arrive. */
  start: () => Promise<void>;
};

/**
 * Open / start flow. Holds a single-flight lock so a double tap
 * never starts a second request.
 */
export function createGameStarter(
  actions: GameStartActions,
  onBusyChange?: (busy: boolean) => void,
): GameStarter {
  const flight = createSingleFlight(onBusyChange);
  const alphabet = actions.alphabet ?? ALPHABET;
  const now = actions.now ?? Date.now;
  const isMounted = actions.isMounted ?? (() => true);

  function fail(unauthorized: boolean) {
    if (unauthorized) actions.onUnauthorized();
    else actions.setPhase("error");
  }

  function play(
    game: StartedGame,
    ring: RingState,
    lastLetter: string | null,
    elapsedMs: number,
  ): string | null {
    const letter = pickNextLetter(ring, alphabet, lastLetter);
    const tick = now();
    actions.setSessionId(game.sessionId);
    actions.setQuestionsByLetter(
      new Map(game.questions.map((q) => [q.letter, { questionId: q.questionId, clue: q.clue }])),
    );
    actions.setRing(letter ? selectLetter(ring, letter) : ring);
    actions.setSelectedLetter(letter);
    actions.setStartedAt(tick - elapsedMs);
    actions.setNow(tick);
    actions.setPhase("playing");
    return letter;
  }

  return {
    get busy() {
      return flight.busy;
    },
    open() {
      return flight.run(async () => {
        actions.resetForNewGame();
        actions.setPhase("loading");

        const result = await actions.fetchRunningGame();
        if (!isMounted()) return;
        if (!result.ok) return fail(result.unauthorized);
        if (result.game === null) return actions.setPhase("ready");

        let ring = createRing(result.game.questions.map((q) => q.letter));
        for (const { letter, outcome } of result.game.questions) {
          if (outcome !== "unanswered") ring = markOutcome(ring, letter, outcome);
        }
        const { lastLetter, elapsedMs } = result.game;
        if (play(result.game, ring, lastLetter, elapsedMs) === null) actions.onNothingLeft();
      });
    },
    start() {
      return flight.run(async () => {
        actions.resetForNewGame();
        actions.setPhase("loading");

        const result = await actions.fetchGame();
        if (!isMounted()) return;

        if (!result.ok) return fail(result.unauthorized);
        play(result.game, createRing(result.game.questions.map((q) => q.letter)), null, 0);
      });
    },
  };
}
