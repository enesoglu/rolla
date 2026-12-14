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
 * `locale` oyun boyunca sabittir (Yeniden oyna da aynı dille başlar); dil
 * değişirse sayfa bu bileşeni `key` ile yeniden kurar.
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

  // Cevap isteği uçarken arayüzü yansıtan `pending` ve kısa hata mesajı.
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Oyunu bitirme: tek uçan istek, başarısızlıkta tekrar deneme (bkz. lib/finish-flow.ts).
  const [finishState, setFinishState] = useState<FinishState>({
    busy: false,
    failed: false,
    retryAfterSeconds: null,
  });
  // Sonuç ekranındaki satır bazlı şikâyet formları.
  const [reports, setReports] = useState<Record<number, RowReportState>>({});
  // Yeni oyun başlatma ("Yeniden dene" ve "Yeniden oyna" dahil): tek uçan istek.
  const [starting, setStarting] = useState(false);

  // Tüm bağlantı mantığı hook içermeyen fabrikada; bu bileşen yalnızca
  // state'i, odak etkilerini ve çizimi taşır (bkz. play-wiring.ts).
  const [wiring] = useState(() =>
    createPlayWiring({
      locale,
      isMounted: () => mountedRef.current,
      onUnauthorized: () => router.replace("/giris"),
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

  // Layout effect: temizliği sayfa kalkarken hemen çalışır. Normal effect'in
  // temizliği sonraya kalabilir, o arada gelen cevap ses çalabilirdi.
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Canlı bölge önce boş mount olur, metni sonra gelir: ekran okuyucu içi dolu
  // gelen bölgeyi sayfanın ilk açılışında atlayabilir.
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
    // Şerit aktif harfi hep aynı yuvaya koyar; elle kaydırılmışsa başa dönsün.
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
        Oyun sayfasının TEK canlı bölgesi: tüm aşamalarda mount kalır,
        yükleme başlayınca metni "Harfler diziliyor" olur. Yükleme ekranındaki
        görünen metin duyuruyu taşımaz — duyuru iki kez okunmasın.
      */}
      <PlayLiveRegion loading={liveRegionReady && phase === "loading"} locale={locale} />
      {screen}
    </>
  );
}

/** Yalnızca BAŞARILI istekte çağrılır; başarısız istekte hiçbir ses çalmaz. */
function playOutcome(outcome: AnswerOutcome) {
  if (outcome === "correct") playCorrect();
  else if (outcome === "wrong") playWrong();
  else playPass();
}
