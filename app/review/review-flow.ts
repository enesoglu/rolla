/**
 * Review screen flow: load the queue, record a verdict, load the next one.
 *
 * ReviewClient uses hooks so it cannot run in a plain unit test; the flow itself
 * lives here with state and side effects injected via `actions` (see
 * lib/finish-flow.ts and app/play/game-start.ts for the same style). The
 * client wiring layer (production endpoints, binding verdict handlers to the
 * SHOWN question, heading focus) lives in review-wiring.ts.
 *
 * Rules:
 *  - Carries a SINGLE in-flight lock (double tap never starts a second request),
 *    and verdict + next question share the SAME lock: no new question is fetched
 *    while a verdict is in flight, and nothing reverts before it finishes.
 *  - Verdicts are bound to the question the member SAW: if `judge`'s questionId
 *    does not match the flow's current question, no request is sent. Otherwise
 *    an event from a stale render (via old React props) could judge the new
 *    question — the game flow solves the same problem by binding to the ring
 *    (see app/play/play-wiring.ts `answerHandler`).
 *  - A failed verdict keeps the question on screen with a short message; the
 *    member can judge the same question again (the same verdict is idempotent on
 *    the server). 403 and 404 are NOT failures: the server rejected the verdict
 *    (question pulled or member revoked) — refresh the queue to get the next
 *    question.
 *  - If the verdict was saved but the next question FAILS to load (network
 *    dropped), the question stays on screen marked "saved" with a button whose
 *    only action is GET: resending the verdict would be misleading since it is
 *    already on the server.
 *  - On 401 the flow stays quiet and calls `onUnauthorized`; revocation is
 *    reported by 403 on both GET and POST — POST reads the reason from the body
 *    and switches straight to "revoked" (even if the follow-up GET gets 429).
 */
import { rateLimitedMessage } from "../../lib/resolve-answer";
import type { Verdict } from "../../lib/review-queue";
import { createSingleFlight } from "../../lib/single-flight";
import {
  REVOKED_MEMBER_MESSAGE,
  type ReviewEndpointFailure,
  type ReviewQuestionPayload,
  type ReviewRequestResult,
  type SubmitReviewRequest,
} from "../../lib/submit-review";
import type { RequestFailure } from "../../lib/post-json";

export type ReviewPhase = "loading" | "question" | "empty" | "error" | "revoked";

export type ReviewState = {
  phase: ReviewPhase;
  /** Present when phase is "question", otherwise null. */
  question: ReviewQuestionPayload | null;
  judgedToday: number;
  /**
   * Verdict was saved, but the next question failed to load: the question stays
   * on screen marked "saved", and the only action is GET via "Sıradaki soru".
   */
  saved: boolean;
  /** Short message when the last verdict request failed; question stays on screen. */
  failure: string | null;
};

export const INITIAL_REVIEW_STATE: ReviewState = {
  phase: "loading",
  question: null,
  judgedToday: 0,
  saved: false,
  failure: null,
};

/** Verdict request failed: server wait seconds on 429, plain text otherwise. */
export function verdictFailureMessage(failure: RequestFailure): string {
  return failure.retryAfterSeconds !== undefined
    ? rateLimitedMessage(failure.retryAfterSeconds)
    : "Hüküm kaydedilemedi; yeniden dene.";
}

export type ReviewActions = {
  /** GET /api/review. */
  fetchQueue: () => Promise<ReviewRequestResult>;
  /**
   * POST /api/review. Carries the 403 reason on failure (see
   * lib/submit-review.ts `ReviewEndpointFailure`).
   */
  submit: (
    request: SubmitReviewRequest,
  ) => Promise<({ ok: false } & ReviewEndpointFailure) | { ok: true }>;
  /** Whether the page is still mounted; state is left untouched once unmounted. */
  isMounted: () => boolean;
  /** Session expired (401): redirect to /login. */
  onUnauthorized: () => void;
  /** Request in flight (aria-disabled on buttons); optional. */
  onBusyChange?: (busy: boolean) => void;
  /** Single state update; receives the flow's current state object. */
  setState: (state: ReviewState) => void;
};

export type ReviewFlow = {
  /** Flow's current state; client renders by reading this. */
  readonly state: ReviewState;
  readonly busy: boolean;
  /** Initial load, "Yeniden dene" and "Sıradaki soru": fetch the queue. */
  load: () => Promise<void>;
  /**
   * Sends a verdict. `shownQuestionId` is the question the member SAW on
   * screen; if it differs from the flow's question, no request is sent. On
   * success, fetches the next question automatically; on 403/404, refreshes the
   * queue.
   */
  judge: (shownQuestionId: number, verdict: Verdict) => Promise<void>;
};

export function createReviewFlow(actions: ReviewActions): ReviewFlow {
  let state = INITIAL_REVIEW_STATE;
  const flight = createSingleFlight(actions.onBusyChange);

  function commit(next: ReviewState): void {
    state = next;
    actions.setState(next);
  }

  /**
   * Writes the queue response to state. Unlocked: caller holds the flight lock.
   * `verdictJustSaved`: this fetch follows a SAVED verdict; if GET fails, the
   * question stays on screen marked "saved" instead of being lost. On refresh
   * (after 403/404) or initial load, showing the error screen is accurate.
   */
  async function applyQueue(verdictJustSaved: boolean): Promise<void> {
    const result = await actions.fetchQueue();
    if (!actions.isMounted()) return;

    if (!result.ok) {
      if (result.unauthorized) {
        actions.onUnauthorized();
        return;
      }
      // GET 403 has one meaning: contributions were revoked. Copy lives in the
      // review-wiring/screen layer; the flow only reports the phase.
      if (result.status === 403) {
        commit({ ...state, phase: "revoked", question: null, saved: false, failure: null });
        return;
      }
      if ((verdictJustSaved || state.saved) && state.question) {
        // Verdict is on the server; only the next question failed to arrive. Keep the question.
        commit({ ...state, phase: "question", saved: true, failure: null });
        return;
      }
      commit({ ...state, phase: "error", question: null, saved: false, failure: null });
      return;
    }

    const { question, judgedToday } = result.value;
    commit({
      phase: question ? "question" : "empty",
      question,
      judgedToday,
      saved: false,
      failure: null,
    });
  }

  return {
    get state() {
      return state;
    },

    get busy() {
      return flight.busy;
    },

    load() {
      return flight.run(() => applyQueue(false));
    },

    judge(shownQuestionId, verdict) {
      return flight.run(async () => {
        // Is this the question the member saw? If not (flow already moved on,
        // event came from a stale render) or if it is already marked "saved",
        // do not send any request.
        const question = state.question;
        if (
          state.phase !== "question" ||
          state.saved ||
          !question ||
          question.questionId !== shownQuestionId
        ) {
          return;
        }

        const result = await actions.submit({ questionId: question.questionId, verdict });
        if (!actions.isMounted()) return;

        if (!result.ok) {
          if (result.status === 401) {
            actions.onUnauthorized();
            return;
          }
          // Revocation reason comes from POST itself: since the rate limit is
          // shared, a follow-up GET might hit 429 and show a generic load error.
          // The reason came in the body (lib/submit-review.ts) so we transition
          // immediately without needing GET.
          if (result.status === 403 && result.serverReason === REVOKED_MEMBER_MESSAGE) {
            commit({ ...state, phase: "revoked", question: null, saved: false, failure: null });
            return;
          }
          // Other 403s (stale question) and 404: retrying is pointless, refresh
          // the queue for the next question.
          if (result.status === 403 || result.status === 404) {
            await applyQueue(false);
            return;
          }
          // Network/timeout/429: keep the question on screen so the member can try again.
          commit({ ...state, failure: verdictFailureMessage(result) });
          return;
        }

        await applyQueue(true);
      });
    },
  };
}
