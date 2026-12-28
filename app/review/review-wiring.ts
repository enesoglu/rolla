/**
 * Review page wiring layer: production endpoints, verdict handler bound to the
 * question the member SAW, and focus transitions. ReviewClient uses hooks so
 * it cannot run in plain tests; this factory is the single hook-free piece and
 * the client and tests share the SAME instances — the client cannot bypass any
 * guard here (see app/play/play-wiring.ts for the same separation).
 */
import type { ReviewRequestResult } from "../../lib/submit-review";
import type { ReviewFlow, ReviewState } from "./review-flow";
import type { Verdict } from "../../lib/review-queue";
import { INITIAL_REVIEW_STATE, createReviewFlow, type ReviewActions } from "./review-flow";

/**
 * Keyboard shortcuts shown on the review screen ("Klavyeden D, H ve E ile de seçebilirsin.").
 * A held key, a modifier or typing into a field is never a verdict: one press saves at once.
 */
export function reviewShortcutVerdict(
  event: Pick<
    KeyboardEvent,
    "key" | "repeat" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "target"
  >,
): Verdict | null {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)
  ) {
    return null;
  }
  switch (event.key.toLocaleLowerCase("tr-TR")) {
    case "d":
      return "sound";
    case "h":
      return "broken";
    case "e":
      return "unsure";
    default:
      return null;
  }
}

export type ReviewWiringDeps = {
  /** GET /api/review (in production, lib/submit-review.ts `fetchReviewQuestion`). */
  fetchQueue: () => Promise<ReviewRequestResult>;
  /** POST /api/review (in production, lib/submit-review.ts `submitReview`). */
  submit: ReviewActions["submit"];
  /** Whether the page is still mounted; late responses are ignored after unmount. */
  isMounted?: () => boolean;
  /** 401: redirect to /login. */
  onUnauthorized: () => void;
  /** Request in flight (aria-disabled); optional. */
  onBusyChange?: (busy: boolean) => void;
  /** React state setter; receives the flow's current state object. */
  setState: (state: ReviewState) => void;
};

export type FocusTargets = {
  /** Focus the screen heading (new question or new phase). */
  heading: () => void;
  /**
   * Focus the "Sıradaki soru" button: the saved state removes the verdict
   * buttons from the screen including the focused one — don't leave focus lost.
   */
  nextQuestionButton: () => void;
};

export type ReviewWiring = {
  /** Flow's current state; client renders by reading this. */
  readonly state: ReviewState;
  /** Fetch the queue: initial load, "Yeniden dene", "Sıradaki soru". */
  load: () => Promise<void>;
  /**
   * Called on every render; the returned handler is bound to the question the
   * member SAW. An event from an older render cannot judge a new question: if
   * the captured questionId differs from the flow's current one, `judge` drops
   * it. When `shownQuestionId` is null (no question), the handler is a no-op.
   */
  verdictHandler: (shownQuestionId: number | null) => (verdict: Verdict) => void;
  /**
   * Called from React's render effect: focuses the HEADING on a new question or
   * new phase; when the "saved" state appears on the same question, focuses the
   * "Sıradaki soru" button in place of the disappeared verdict buttons. Must
   * run in a render effect — when the flow commits state, the button ref is
   * not attached to the new render yet.
   */
  syncFocus: (next: ReviewState, targets: FocusTargets) => void;
};

/** Focus decision: focus the heading whenever PHASE or QUESTION changed (except loading). */
function shouldFocusHeading(prev: ReviewState, next: ReviewState): boolean {
  if (next.phase === "loading") return false;
  return prev.phase !== next.phase || prev.question?.questionId !== next.question?.questionId;
}

/** Saved indicator on the same question: verdict buttons disappeared, focus next button. */
function shouldFocusNextQuestion(prev: ReviewState, next: ReviewState): boolean {
  return (
    prev.phase === "question" &&
    next.phase === "question" &&
    !prev.saved &&
    next.saved &&
    prev.question?.questionId === next.question?.questionId
  );
}

export function createReviewWiring(deps: ReviewWiringDeps): ReviewWiring {
  const flow: ReviewFlow = createReviewFlow({
    fetchQueue: deps.fetchQueue,
    submit: deps.submit,
    isMounted: () => (deps.isMounted?.() ?? true),
    onUnauthorized: deps.onUnauthorized,
    onBusyChange: deps.onBusyChange,
    setState: deps.setState,
  });

  let lastSeenState: ReviewState = INITIAL_REVIEW_STATE;

  return {
    get state() {
      return flow.state;
    },

    load: () => flow.load(),

    verdictHandler(shownQuestionId) {
      return (verdict) => {
        if (shownQuestionId === null) return;
        void flow.judge(shownQuestionId, verdict);
      };
    },

    syncFocus(next, targets) {
      if (shouldFocusHeading(lastSeenState, next)) {
        targets.heading();
      } else if (shouldFocusNextQuestion(lastSeenState, next)) {
        targets.nextQuestionButton();
      }
      lastSeenState = next;
    },
  };
}
