/**
 * Game start flow: send the request, write the result to phase and game state.
 * PlayClient uses hooks so it cannot run in plain tests; the flow lives here
 * with state setters injected via `actions` (see lib/resolve-answer.ts).
 */
import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import type { FinishState } from "../../lib/finish-flow";
import { postJson, type RequestOptions } from "../../lib/post-json";
import { createRing, pickNextLetter, selectLetter, type RingState } from "../../lib/ring";
import { createSingleFlight } from "../../lib/single-flight";
import type { FinishResult } from "../../lib/submit-finish";
import { DEFAULT_LOCALE, type Locale } from "../../lib/texts";
import type { RowReportState } from "./report-controls";

export type PlayPhase = "loading" | "playing" | "finished" | "error";
export type GameQuestion = { questionId: number; letter: string; clue: string };
export type QuestionInfo = { questionId: number; clue: string };
export type StartedGame = { sessionId: number; questions: GameQuestion[] };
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
  start: () => Promise<void>;
};

/**
 * Start / retry / play-again flow. Holds a single-flight lock so a double tap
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

  return {
    get busy() {
      return flight.busy;
    },
    start() {
      return flight.run(async () => {
        actions.resetForNewGame();
        actions.setPhase("loading");

        const result = await actions.fetchGame();
        if (!isMounted()) return;

        if (!result.ok) {
          if (result.unauthorized) {
            actions.onUnauthorized();
            return;
          }
          actions.setPhase("error");
          return;
        }

        const map = new Map<string, QuestionInfo>(
          result.game.questions.map((q) => [
            q.letter,
            { questionId: q.questionId, clue: q.clue },
          ]),
        );
        const initialRing = createRing(result.game.questions.map((q) => q.letter));
        const firstLetter = pickNextLetter(initialRing, alphabet, null);
        const startTick = now();

        actions.setSessionId(result.game.sessionId);
        actions.setQuestionsByLetter(map);
        actions.setRing(firstLetter ? selectLetter(initialRing, firstLetter) : initialRing);
        actions.setSelectedLetter(firstLetter);
        actions.setStartedAt(startTick);
        actions.setNow(startTick);
        actions.setPhase("playing");
      });
    },
  };
}
