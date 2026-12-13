/**
 * Oyun başlatma akışı: isteği at, sonucu phase'e ve oyun durumuna yaz.
 * PlayClient hook kullandığı için düz testte çalıştırılamıyor; akış burada,
 * state ayarlayıcıları `actions` ile enjekte ediliyor (bkz. lib/resolve-answer.ts).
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
 * Yeni oyun başlatma isteği. Cevap ve bitirme istekleriyle AYNI hata yolunu
 * kullanır (bkz. lib/post-json.ts): ağ hatası, 10 sn zaman aşımı, bozuk gövde
 * ve OK olmayan HTTP fırlatmadan tek sonuca iner. 401 ayrı işaretlenir ki
 * istemci hata ekranı yerine `/giris`e yönlendirebilsin; 429'da sunucunun
 * söylediği bekleme süresi failure ile taşınır. `locale` havuzu seçer; yeniden
 * oyna da aynı dille çağırır.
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

/** PlayClient'ın yeni oyun isteği: oyunun dili sabit, "Yeniden oyna" da bundan geçer. */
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
 * Yeni oyun başlarken önceki oyundan kalan her durumu temizler:
 * halka, seçili harf, cevap metni, hatalar, sayaç, bitirme ve cevap akışları
 * ve açık/dolu tüm şikâyet formları.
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
 * Başlat / yeniden dene / yeniden oyna akışı. Tek uçan istek kilidi taşır:
 * çift dokunuşta ikinci istek hiç başlamaz.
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
