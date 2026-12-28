"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { FinishState } from "../../lib/finish-flow";
import { GAME_DURATION_MS, remainingSeconds } from "../../lib/countdown";
import {
  getFocusableElements,
  readDesktopLayout,
  subscribeDesktopLayout,
  trapFocusKeyDown,
} from "../../lib/focus-trap";
import type { RingState } from "../../lib/ring";
import { isMuted, playCorrect, playPass, playWrong, primeAudioContext, setMuted } from "../../lib/sound";
import type { AnswerOutcome } from "../../lib/submit-answer";
import { submitAnswer } from "../../lib/submit-answer";
import { submitFinish, type FinishResult } from "../../lib/submit-finish";
import { DEFAULT_LOCALE, localePath, type Locale } from "../../lib/texts";
import type { AnswerFeedback } from "./answer-form";
import { readCompactView, subscribeCompactView } from "./compact-view";
import {
  fetchGameFor,
  fetchRunningGame,
  type PlayPhase,
  type QuestionInfo,
} from "./game-start";
import { GameScreen } from "./game-screen";
import { createPlayWiring, finishFailureMessage } from "./play-wiring";
import type { RowReportState } from "./report-controls";
import {
  defaultResultsFilter,
  ResultsScreen,
  type ResultsFilter,
} from "./results-screen";
import { LoadingScreen, PlayLiveRegion, ReadyScreen, StartErrorScreen } from "./start-screens";

const GAME_DURATION_SECONDS = GAME_DURATION_MS / 1000;
const LAST_SECONDS_THRESHOLD = 15;
const FEEDBACK_DURATION_MS = 950;
const COUNTDOWN_FROM = 3;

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
  const [answerFeedback, setAnswerFeedback] = useState<AnswerFeedback | null>(null);
  const [finishConfirmOpen, setFinishConfirmOpen] = useState(false);
  const [resultsFilter, setResultsFilter] = useState<ResultsFilter>("wrong-and-passed");
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [finishResult, setFinishResult] = useState<FinishResult | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [muted, setMutedState] = useState(() => isMuted());
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const finishDialogRef = useRef<HTMLDivElement>(null);
  const stayButtonRef = useRef<HTMLButtonElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const reportDialogRef = useRef<HTMLDivElement>(null);
  const reportPanelRef = useRef<HTMLElement>(null);
  const resultsFilterRef = useRef<HTMLButtonElement>(null);
  const focusReportAfterResize = useRef(false);
  const mountedRef = useRef(true);
  const compact = useSyncExternalStore(subscribeCompactView, readCompactView, () => false);
  const subscribeReportLayout = useCallback((onChange: () => void) =>
    subscribeDesktopLayout(() => {
      // Read focus before React replaces the panel or makes the results inert.
      const panel = reportDialogRef.current ?? reportPanelRef.current;
      focusReportAfterResize.current = !readDesktopLayout() ||
        Boolean(panel?.contains(document.activeElement));
      onChange();
    }), []);
  const isDesktop = useSyncExternalStore(subscribeReportLayout, readDesktopLayout, () => true);

  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [finishState, setFinishState] = useState<FinishState>({
    busy: false,
    failed: false,
    retryAfterSeconds: null,
  });
  const [reports, setReports] = useState<Record<number, RowReportState>>({});
  const [starting, setStarting] = useState(false);

  // All wiring logic lives in the hook-free factory; this component only holds
  // state, focus effects and rendering (see play-wiring.ts).
  const [wiring] = useState(() =>
    createPlayWiring({
      locale,
      isMounted: () => mountedRef.current,
      onUnauthorized: () => router.replace(localePath("/login", locale)),
      fetchGame: fetchGameFor(locale),
      fetchRunningGame: () => fetchRunningGame(undefined, locale),
      submitAnswer,
      submitFinish,
      playOutcomeSound: playOutcome,
      onAnswerFeedback: setAnswerFeedback,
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
      setFinishResult: (result) => {
        setFinishResult(result);
        setFinishConfirmOpen(false);
        if (result) {
          setResultsFilter(defaultResultsFilter(result.answerKey));
        }
      },
      setElapsedSeconds,
      setFinishState,
      setReports,
      setStarting,
    }),
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [liveRegionReady, setLiveRegionReady] = useState(false);

  useEffect(() => {
    setLiveRegionReady(true);
    void wiring.starter.open();
  }, [wiring]);

  useEffect(() => {
    if (phase === "ready") startButtonRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (phase !== "countdown") return;
    const id = setTimeout(() => {
      if (countdown > 1) setCountdown(countdown - 1);
      else void wiring.starter.start();
    }, 1000);
    return () => clearTimeout(id);
  }, [phase, countdown, wiring]);

  useEffect(() => {
    if (phase !== "playing" || startedAt === null) return;
    const id = setInterval(() => void wiring.handleTick(), 1000);
    return () => clearInterval(id);
  }, [phase, startedAt, sessionId, wiring]);

  useLayoutEffect(() => {
    // Closing the finish dialog comes back here too: the player goes on typing.
    if (phase !== "playing" || finishConfirmOpen) return;
    inputRef.current?.focus();
    // Strip places the active letter 3rd from the start; reset any manual scroll.
    trackRef.current?.scrollTo({ left: 0 });
  }, [phase, selectedLetter, finishConfirmOpen]);

  // Dismiss visual right/wrong feedback after a short beat so the next clue takes over.
  useEffect(() => {
    if (!answerFeedback) return;
    const id = setTimeout(() => setAnswerFeedback(null), FEEDBACK_DURATION_MS);
    return () => clearTimeout(id);
  }, [answerFeedback]);

  function stayInGame() {
    setFinishConfirmOpen(false);
  }

  // Early-finish confirmation modal: focus primary button, trap Tab, Escape closes.
  useEffect(() => {
    if (!finishConfirmOpen) return;
    stayButtonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        stayInGame();
        return;
      }
      trapFocusKeyDown(e, finishDialogRef.current);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finishConfirmOpen]);

  // Report panel / phone modal sheet: Escape cancels; on phone (< 1024px) Tab is trapped inside the sheet.
  useEffect(() => {
    if (phase !== "finished") return;
    const openId = Object.entries(reports).find(([, r]) => r.open && !r.done)?.[0];
    if (!openId) return;
    const questionId = Number(openId);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        wiring.reportManager.handlers.onCancel(questionId);
        return;
      }
      if (!isDesktop) {
        trapFocusKeyDown(e, reportDialogRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, reports, isDesktop, wiring]);

  useEffect(() => {
    if (phase === "finished") {
      resultHeadingRef.current?.focus();
    }
  }, [phase]);

  useLayoutEffect(() => {
    wiring.syncReportsFocus(reports, resultsFilterRef.current);
  }, [reports, wiring]);

  // Opening the desktop side panel reflows the list: keep the reported row in sight.
  const openReportId = Object.entries(reports).find(([, r]) => r.open && !r.done)?.[0];
  useLayoutEffect(() => {
    if (openReportId && readDesktopLayout()) {
      document.getElementById(`result-${openReportId}`)?.scrollIntoView({ block: "center" });
    }
  }, [openReportId]);

  useLayoutEffect(() => {
    if (focusReportAfterResize.current) {
      const panel = reportDialogRef.current ?? reportPanelRef.current;
      if (panel) getFocusableElements(panel)[0]?.focus();
      focusReportAfterResize.current = false;
    }
  }, [isDesktop]);

  const remaining = startedAt ? remainingSeconds(startedAt, GAME_DURATION_MS, now) : 0;
  const minutes = String(Math.floor(remaining / 60));
  const seconds = String(remaining % 60).padStart(2, "0");
  const remainingRatio = startedAt ? remaining / GAME_DURATION_SECONDS : 1;
  const isLastSeconds = startedAt !== null && remaining > 0 && remaining <= LAST_SECONDS_THRESHOLD;
  const currentClue = selectedLetter ? questionsByLetter.get(selectedLetter)?.clue : null;
  const unseenCount = Object.values(ring).filter((s) => s === "idle").length;

  function handleAnswerChange(value: string) {
    if (answerFeedback) setAnswerFeedback(null);
    setAnswerText(value);
  }

  const screen =
    phase === "loading" ? (
      <LoadingScreen compact={compact} locale={locale} />
    ) : phase === "ready" ? (
      <ReadyScreen
        locale={locale}
        startButtonRef={startButtonRef}
        onStart={() => {
          primeAudioContext();
          setCountdown(COUNTDOWN_FROM);
          wiring.beginCountdown();
        }}
      />
    ) : phase === "countdown" ? (
      <LoadingScreen compact={compact} countdown={countdown} locale={locale} />
    ) : phase === "error" ? (
      <StartErrorScreen
        busy={starting}
        locale={locale}
        onRetry={() => void wiring.starter.open()}
        rateLimitSeconds={wiring.startRateLimitSeconds ?? undefined}
      />
    ) : phase === "finished" && finishResult ? (
      <ResultsScreen
        correctCount={finishResult.correctCount}
        wrongCount={finishResult.wrongCount}
        passCount={finishResult.passCount}
        durationSeconds={elapsedSeconds}
        answerKey={finishResult.answerKey}
        onPlayAgain={wiring.showReady}
        playAgainBusy={starting}
        headingRef={resultHeadingRef}
        reports={reports}
        reportHandlers={wiring.reportManager.handlers}
        reportRefs={wiring.reportRowRefs}
        reportModal={!isDesktop}
        reportDialogRef={reportDialogRef}
        reportPanelRef={reportPanelRef}
        filter={resultsFilter}
        activeFilterRef={resultsFilterRef}
        onFilterChange={setResultsFilter}
        locale={locale}
        canReport={signedIn}
      />
    ) : (
      <GameScreen
        locale={locale}
        minutes={minutes}
        seconds={seconds}
        remainingRatio={remainingRatio}
        isLastSeconds={isLastSeconds}
        muted={muted}
        onToggleMuted={() => {
          const next = !muted;
          setMuted(next);
          setMutedState(next);
        }}
        ring={ring}
        compact={compact}
        trackRef={trackRef}
        answerFeedback={answerFeedback}
        onRequestFinish={() => setFinishConfirmOpen(true)}
        finishConfirm={{
          open: finishConfirmOpen,
          unseenCount,
          busy: finishState.busy,
          dialogRef: finishDialogRef,
          stayButtonRef,
          onStay: stayInGame,
          onConfirm: () => {
            setFinishConfirmOpen(false);
            void wiring.finishGame("manual");
          },
        }}
        answerForm={
          selectedLetter && currentClue
            ? {
                clue: currentClue,
                answerText,
                onAnswerChange: handleAnswerChange,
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
      <PlayLiveRegion
        loading={liveRegionReady && phase === "loading"}
        countdown={phase === "countdown" ? countdown : null}
        locale={locale}
      />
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
