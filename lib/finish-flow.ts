/**
 * Finish-game flow: single in-flight request, clearing "finishing" on failure,
 * and manual retries. Separated from PlayClient (which uses React hooks) so
 * it can be unit tested; state and side effects are injected via `actions` and
 * `onStateChange`.
 *
 *  - On failure (non-OK response, network error, 10s timeout, garbled body),
 *    the lock releases and `failed` becomes true so the UI can show "Try again".
 *  - `"manual"` trigger (button, end-game command, last letter) always retries.
 *  - `"auto"` trigger (timer tick after expiration) pauses after a failed
 *    attempt so it does not hammer a struggling server every second.
 *  - Once finished successfully, subsequent calls are no-ops.
 */
import { createSingleFlight } from "./single-flight";
import { TEXTS } from "./texts";
import type { FinishResult, SubmitFinishResult } from "./submit-finish";

export const FINISH_REQUEST_FAILED_MESSAGE = TEXTS.tr.game.finishFailed;

/** `"auto"`: timer expiration. `"manual"`: player-initiated finish or retry. */
export type FinishTrigger = "auto" | "manual";

export type FinishState = {
  /** A finish request is currently in flight. */
  busy: boolean;
  /** The last completed attempt failed (remains true while retrying). */
  failed: boolean;
  /** Retry delay in seconds if the last failed attempt got 429; otherwise null. */
  retryAfterSeconds: number | null;
};

export type FinishActions = {
  submit: (sessionId: number) => Promise<SubmitFinishResult>;
  onFinished: (result: FinishResult) => void;
};

export type FinishFlow = {
  readonly state: FinishState;
  run(trigger: FinishTrigger, sessionId: number | null, actions: FinishActions): Promise<void>;
};

export function createFinishFlow(onStateChange?: (state: FinishState) => void): FinishFlow {
  let failed = false;
  let failedRetryAfter: number | null = null;
  let finished = false;

  const flight = createSingleFlight(() =>
    onStateChange?.({ busy: flight.busy, failed, retryAfterSeconds: failedRetryAfter }),
  );

  return {
    get state() {
      return { busy: flight.busy, failed, retryAfterSeconds: failedRetryAfter };
    },

    async run(trigger, sessionId, actions) {
      if (!sessionId || finished) return;
      if (trigger === "auto" && failed) return;

      await flight.run(async () => {
        try {
          const result = await actions.submit(sessionId);
          if (result.ok) {
            failed = false;
            failedRetryAfter = null;
            finished = true;
            actions.onFinished(result.result);
          } else {
            failed = true;
            failedRetryAfter = result.retryAfterSeconds ?? null;
          }
        } catch {
          // `submit` should not throw, but never leave the player stuck on "finishing".
          failed = true;
          failedRetryAfter = null;
        }
      });
    },
  };
}
