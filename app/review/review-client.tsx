"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { fetchReviewQuestion, submitReview } from "../../lib/submit-review";
import {
  INITIAL_REVIEW_STATE,
  type ReviewState,
} from "./review-flow";
import { createReviewWiring, reviewShortcutVerdict } from "./review-wiring";
import { ReviewScreen } from "./review-screen";

/**
 * Client side of the review screen: state, focus and rendering. All wiring
 * logic lives in the hook-free factory (review-wiring.ts -> review-flow.ts);
 * this component only holds React state, effects and rendering (see
 * app/play/play-client.tsx for the same separation).
 */
export default function ReviewClient() {
  const router = useRouter();
  const [state, setState] = useState<ReviewState>(INITIAL_REVIEW_STATE);
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  const [wiring] = useState(() =>
    createReviewWiring({
      fetchQueue: fetchReviewQuestion,
      submit: submitReview,
      isMounted: () => mountedRef.current,
      onUnauthorized: () => router.replace("/login"),
      onBusyChange: setBusy,
      setState,
    }),
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    void wiring.load();
    return () => {
      mountedRef.current = false;
    };
  }, [wiring]);

  // Focus: move to the heading on a new question or phase; move to "Sıradaki soru"
  // when the saved indicator removes the verdict buttons. The decision lives in
  // wiring (syncFocus); this only runs the render effect. Events from an older
  // render remain bound to the older question: onVerdict carries the SHOWN
  // question id, and the flow drops mismatched verdict requests.
  useEffect(() => {
    wiring.syncFocus(state, {
      heading: () => headingRef.current?.focus(),
      nextQuestionButton: () => nextButtonRef.current?.focus(),
    });
  }, [state, wiring]);

  // Keyboard shortcuts ("Klavyeden D, H ve E ile de seçebilirsin.") when a
  // question is active and waiting for a verdict. Shares the shown-question
  // handler with button clicks so single-flight and stale-render guards apply.
  const shownQuestionId =
    state.phase === "question" && !state.saved ? (state.question?.questionId ?? null) : null;
  useEffect(() => {
    if (shownQuestionId === null || busy) return;
    const onVerdict = wiring.verdictHandler(shownQuestionId);
    function handleKeyDown(event: KeyboardEvent) {
      const verdict = reviewShortcutVerdict(event);
      if (!verdict) return;
      event.preventDefault();
      onVerdict(verdict);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [shownQuestionId, busy, wiring]);

  return (
    <ReviewScreen
      phase={state.phase}
      question={state.question ?? undefined}
      judgedToday={state.judgedToday}
      saved={state.saved}
      busy={busy}
      failure={state.failure}
      headingRef={headingRef}
      nextButtonRef={nextButtonRef}
      onVerdict={wiring.verdictHandler(state.question?.questionId ?? null)}
      onRetry={() => void wiring.load()}
      onNext={() => void wiring.load()}
    />
  );
}
