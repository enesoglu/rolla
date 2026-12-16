/**
 * Flow that processes a single answer/pass: send request, advance ring based on
 * result. Separated from PlayClient (which uses React hooks) so it can be unit
 * tested; state and side effects are injected via `actions`.
 *
 * On failed requests (non-OK response, network error, timeout, malformed body):
 *  - letter does NOT advance and ring does not change,
 *  - no sound plays,
 *  - typed answer stays in the input box so the player can retry,
 *  - a short error message is shown.
 *
 * This function NEVER throws on failure: it returns normally so the caller's
 * `single-flight` lock is always released.
 */
import { isEndGameCommand } from "./answer";
import { isComplete, markOutcome, pickNextLetter, selectLetter, type RingState } from "./ring";
import type { AnswerOutcome, SubmitAnswerRequest, SubmitResult } from "./submit-answer";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "./texts";

export const ANSWER_REQUEST_FAILED_MESSAGE = TEXTS.tr.game.answerFailed;

/**
 * Rate-limit (429) message — the ONLY failure type where the wait time is
 * known from the server's `Retry-After` header (lib/post-json.ts). Shared so
 * moderation panels and play screens stay consistent.
 */
export function rateLimitedMessage(
  retryAfterSeconds: number,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return TEXTS[locale].game.rateLimited(retryAfterSeconds);
}

/** Game state observed by the current render. */
export type ResolveContext = {
  sessionId: number | null;
  selectedLetter: string | null;
  ring: RingState;
  alphabet: readonly string[];
  /** Locale for error copy and end-game command; defaults to Turkish. */
  locale?: Locale;
  questionIdForLetter: (letter: string) => number | undefined;
};

export type ResolveActions = {
  submit: (request: SubmitAnswerRequest) => Promise<SubmitResult>;
  playOutcome: (outcome: AnswerOutcome) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setAnswerText: (text: string) => void;
  setError: (message: string | null) => void;
  finishGame: () => void;
};

export async function resolveAnswer(
  ctx: ResolveContext,
  actions: ResolveActions,
  answer: string,
): Promise<void> {
  const { selectedLetter, sessionId } = ctx;
  if (!selectedLetter || !sessionId) return;

  const locale = ctx.locale ?? DEFAULT_LOCALE;

  // Typing the locale's end-game command ("bitir" / "finish") ends the session
  // directly instead of submitting an answer.
  if (isEndGameCommand(answer, locale)) {
    actions.finishGame();
    return;
  }

  const questionId = ctx.questionIdForLetter(selectedLetter);
  if (questionId === undefined) return;

  // New attempt clears any prior error; re-set below if this one fails.
  actions.setError(null);

  const result = await actions.submit({ sessionId, questionId, answer });

  if (!result.ok) {
    actions.setError(
      result.retryAfterSeconds === undefined
        ? TEXTS[locale].game.answerFailed
        : rateLimitedMessage(result.retryAfterSeconds, locale),
    );
    return;
  }

  actions.playOutcome(result.outcome);

  const resolvedRing = markOutcome(ctx.ring, selectedLetter, result.outcome);
  actions.setAnswerText("");

  if (isComplete(resolvedRing)) {
    actions.setRing(resolvedRing);
    actions.setSelectedLetter(null);
    actions.finishGame();
    return;
  }

  const nextLetter = pickNextLetter(resolvedRing, ctx.alphabet, selectedLetter);
  actions.setRing(nextLetter ? selectLetter(resolvedRing, nextLetter) : resolvedRing);
  actions.setSelectedLetter(nextLetter);
}
