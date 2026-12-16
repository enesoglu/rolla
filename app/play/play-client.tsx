"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { FinishState } from "../../lib/finish-flow";
import { GAME_DURATION_MS, remainingSeconds } from "../../lib/countdown";
import type { RingState } from "../../lib/ring";
import { isMuted, playCorrect, playPass, playWrong, setMuted } from "../../lib/sound";
import type { AnswerOutcome } from "../../lib/submit-answer";
import { submitAnswer } from "../../lib/submit-answer";
import { submitFinish, type FinishResult } from "../../lib/submit-finish";
import { DEFAULT_LOCALE, type Locale } from "../../lib/texts";
import { readCompactView, subscribeCompactView } from "./compact-view";
import { fetchGameFor, type PlayPhase, type QuestionInfo } from "./game-start";
import { GameScreen } from "./game-screen";
import { createPlayWiring, finishFailureMessage } from "./play-wiring";
import type { RowReportState } from "./report-controls";
import { ResultsScreen } from "./results-screen";
import { LoadingScreen, PlayLiveRegion, StartErrorScreen } from "./start-screens";

/**
 * `locale` stays fixed for the entire game ("Yeniden oyna" starts in the same
 * locale); if the route locale changes, the page remounts this component via `key`.
 */
export default function PlayClient({
  locale = DEFAULT_LOCALE,
  signedIn = true,
}: {
  locale?: Locale;
  /** Guests cannot report clues: the results screen shows a sign-in link instead. */
  signedIn?: boolean;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<PlayPhase>("loading");
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [questionsByLetter, setQuestionsByLetter] = useState<Map<string, QuestionInfo>>(
    new Map(),
  );
  const [ring, setRing] = useState<RingState>({});
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState("");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [finishResult, setFinishResult] = useState<FinishResult | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [muted, setMutedState] = useState(() => isMuted());
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(true);
  const compact = useSyncExternalStore(subscribeCompactView, readCompactView, () => false);

  // Reflects an in-flight answer request and a short error message.
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Finishing the game: single-flight request with manual retry on failure (see lib/finish-flow.ts).
  const [finishState, setFinishState] = useState<FinishState>({
    busy: false,
    failed: false,
    retryAfterSeconds: null,
  });
  // Per-row report forms on the results screen.
  const [reports, setReports] = useState<Record<number, RowReportState>>({});
  // Starting a new game (including "Yeniden dene" and "Yeniden oyna"): single-flight request.
  const [starting, setStarting] = useState(false);

  // All wiring logic lives in the hook-free factory; this component only holds
  // state, focus effects and rendering (see play-wiring.ts).
  const [wiring] = useState(() =>
    createPlayWiring({
      locale,
      isMounted: () => mountedRef.current,
      onUnauthorized: () => router.replace("/login"),
      fetchGame: fetchGameFor(locale),
      submitAnswer,
      submitFinish,
      playOutcomeSound: playOutcome,
      setPhase,
      setSessionId,
      setQuestionsByLetter,
      setRing,
      setSelectedLetter,
      setAnswerText,
      setErrorMessage,
      setStartedAt,
      setNow,
      setPending,
      setFinishResult,
      setElapsedSeconds,
      setFinishState,
      setReports,
      setStarting,
    }),
  );

  // Layout effect: cleanup runs immediately on unmount. A regular effect's
  // cleanup can run later, letting an in-flight answer play sound in between.
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Live region mounts empty first and receives text afterwards: screen readers
  // can skip a live region that mounts already populated on initial load.
  const [liveRegionReady, setLiveRegionReady] = useState(false);

  useEffect(() => {
    setLiveRegionReady(true);
    void wiring.starter.start();
  }, [wiring]);

  useEffect(() => {
    if (phase !== "playing" || startedAt === null) return;
    const id = setInterval(() => void wiring.handleTick(), 1000);
    return () => clearInterval(id);
  }, [phase, startedAt, sessionId]);

  useEffect(() => {
    if (phase !== "playing") return;
    inputRef.current?.focus();
    // Strip places the active letter at the start slot; reset any manual scroll.
    trackRef.current?.scrollTo({ left: 0 });
  }, [phase, selectedLetter]);

  useEffect(() => {
    if (phase === "finished") {
      resultHeadingRef.current?.focus();
    }
  }, [phase]);

  useEffect(() => {
    wiring.syncReportsFocus(reports);
  }, [reports]);

  const remaining = startedAt ? remainingSeconds(startedAt, GAME_DURATION_MS, now) : 0;
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");
  const currentClue = selectedLetter ? questionsByLetter.get(selectedLetter)?.clue : null;

  const screen =
    phase === "loading" ? (
      <LoadingScreen compact={compact} locale={locale} />
    ) : phase === "error" ? (
      <StartErrorScreen
        busy={starting}
        locale={locale}
        onRetry={() => void wiring.starter.start()}
        rateLimitSeconds={wiring.startRateLimitSeconds ?? undefined}
      />
    ) : phase === "finished" && finishResult ? (
      <ResultsScreen
        correctCount={finishResult.correctCount}
        wrongCount={finishResult.wrongCount}
        passCount={finishResult.passCount}
        durationSeconds={elapsedSeconds}
        answerKey={finishResult.answerKey}
        onPlayAgain={() => void wiring.starter.start()}
        playAgainBusy={starting}
        headingRef={resultHeadingRef}
        reports={reports}
        reportHandlers={wiring.reportManager.handlers}
        reportRefs={wiring.reportRowRefs}
        locale={locale}
        canReport={signedIn}
      />
    ) : (
      <GameScreen
        locale={locale}
        minutes={minutes}
        seconds={seconds}
        muted={muted}
        onToggleMuted={() => {
          const next = !muted;
          setMuted(next);
          setMutedState(next);
        }}
        ring={ring}
        onSelectLetter={wiring.handleSelectLetter}
        compact={compact}
        trackRef={trackRef}
        answerForm={
          selectedLetter && currentClue
            ? {
                clue: currentClue,
                answerText,
                onAnswerChange: setAnswerText,
                onResolve: wiring.answerHandler(ring),
                inputRef,
                flight: wiring.answerFlight,
                pending,
                error: errorMessage,
              }
            : null
        }
        finishFailure={
          finishState.failed
            ? {
                message: finishFailureMessage(finishState, locale),
                busy: finishState.busy,
                onRetry: () => void wiring.finishGame("manual"),
              }
            : null
        }
      />
    );

  return (
    <>
      {/*
        The play page's SINGLE live region: stays mounted across all phases;
        when loading starts its text becomes "Harfler diziliyor". The visible
        loading screen text does not carry the announcement so it is not read twice.
      */}
      <PlayLiveRegion loading={liveRegionReady && phase === "loading"} locale={locale} />
      {screen}
    </>
  );
}

/** Called ONLY on a successful request; failed requests play no sound. */
function playOutcome(outcome: AnswerOutcome) {
  if (outcome === "correct") playCorrect();
  else if (outcome === "wrong") playWrong();
  else playPass();
}
