"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import { GAME_DURATION_MS, isExpired, remainingSeconds } from "../../lib/countdown";
import {
  createFinishFlow,
  FINISH_REQUEST_FAILED_MESSAGE,
  type FinishState,
  type FinishTrigger,
} from "../../lib/finish-flow";
import { resolveAnswer } from "../../lib/resolve-answer";
import { createRing, pickNextLetter, selectLetter, type RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import { createSingleFlight } from "../../lib/single-flight";
import { isMuted, playCorrect, playPass, playWrong, primeAudioContext, setMuted } from "../../lib/sound";
import { submitAnswer, type AnswerOutcome } from "../../lib/submit-answer";
import { submitFinish, type FinishResult } from "../../lib/submit-finish";
import { readCompactView, subscribeCompactView } from "./compact-view";
import { GameScreen } from "./game-screen";
import { ReportControls } from "./report-controls";

type GameQuestion = { questionId: number; letter: string; clue: string };
type QuestionInfo = { questionId: number; clue: string };
export default function PlayClient() {
  const [phase, setPhase] = useState<"loading" | "playing" | "finished" | "error">("loading");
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
  const [muted, setMutedState] = useState(() => isMuted());
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const compact = useSyncExternalStore(subscribeCompactView, readCompactView, () => false);
  // Aynı anda tek cevap/pas isteği. `pending` yalnızca arayüzü yansıtır; asıl
  // kilit `flight` içinde ve senkron (bkz. lib/single-flight.ts).
  const [pending, setPending] = useState(false);
  const [flight] = useState(() => createSingleFlight(setPending));
  // Son cevap isteği başarısız olduysa gösterilen kısa mesaj (bkz. lib/resolve-answer.ts).
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Oyunu bitirme: tek uçan istek, başarısızlıkta tekrar deneme (bkz. lib/finish-flow.ts).
  const [finishState, setFinishState] = useState<FinishState>({ busy: false, failed: false });
  const [finishFlow] = useState(() => createFinishFlow(setFinishState));

  useEffect(() => {
    let cancelled = false;

    async function start() {
      const res = await fetch("/api/game", { method: "POST" });
      if (!res.ok) {
        if (!cancelled) setPhase("error");
        return;
      }

      const data: { sessionId: number; questions: GameQuestion[] } = await res.json();
      if (cancelled) return;

      const map = new Map<string, QuestionInfo>(
        data.questions.map((q) => [q.letter, { questionId: q.questionId, clue: q.clue }]),
      );
      const initialRing = createRing(data.questions.map((q) => q.letter));
      const firstLetter = pickNextLetter(initialRing, ALPHABET, null);

      setSessionId(data.sessionId);
      setQuestionsByLetter(map);
      setRing(firstLetter ? selectLetter(initialRing, firstLetter) : initialRing);
      setSelectedLetter(firstLetter);
      setStartedAt(Date.now());
      setPhase("playing");
    }

    start();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing" || startedAt === null) return;
    const id = setInterval(() => {
      const tick = Date.now();
      setNow(tick);
      if (isExpired(startedAt, GAME_DURATION_MS, tick)) {
        // Otomatik: başarısız bir denemeden sonra susar, oyuncu elle tekrar dener.
        void finishGame("auto");
      }
    }, 1000);
    return () => clearInterval(id);
  }, [phase, startedAt]);

  useEffect(() => {
    inputRef.current?.focus();
    // Şerit aktif harfi hep aynı yuvaya koyar; elle kaydırılmışsa başa dönsün.
    trackRef.current?.scrollTo({ left: 0 });
  }, [selectedLetter]);

  function finishGame(trigger: FinishTrigger = "manual") {
    return finishFlow.run(trigger, sessionId, {
      submit: submitFinish,
      onFinished: (data) => {
        setFinishResult(data);
        setPhase("finished");
      },
    });
  }

  async function resolveCurrent(answer: string) {
    await resolveAnswer(
      {
        sessionId,
        selectedLetter,
        ring,
        alphabet: ALPHABET,
        questionIdForLetter: (letter) => questionsByLetter.get(letter)?.questionId,
      },
      {
        submit: submitAnswer,
        playOutcome,
        setRing,
        setSelectedLetter,
        setAnswerText,
        setError: setErrorMessage,
        finishGame: () => void finishGame("manual"),
      },
      answer,
    );
  }

  function handleSelectLetter(letter: string) {
    primeAudioContext();
    if (ring[letter] === undefined) return;
    setErrorMessage(null);
    setRing((r) => selectLetter(r, letter));
    setSelectedLetter(letter);
  }

  if (phase === "loading") {
    return <main className="p-lg">Yükleniyor...</main>;
  }
  if (phase === "error") {
    return <main className="p-lg">Oyun başlatılamadı.</main>;
  }
  if (phase === "finished" && finishResult) {
    return (
      <main className="flex min-h-screen flex-col items-center gap-lg p-lg">
        <h1 className="text-2xl font-bold">Oyun bitti</h1>
        <p>
          Doğru: {finishResult.correctCount} · Yanlış: {finishResult.wrongCount} · Pas:{" "}
          {finishResult.passCount}
        </p>
        <ul className="flex w-full max-w-text flex-col gap-sm">
          {finishResult.answerKey.map((item) => (
            <li key={item.letter} className="rounded-md border border-border p-sm">
              <div className="flex items-center justify-between gap-sm">
                <span>
                  <strong>{item.letter.toLocaleUpperCase("tr-TR")}</strong> — {item.clue}
                </span>
                <span className={outcomeLabelClass(item.outcome)}>
                  {OUTCOME_LABELS[item.outcome]}
                </span>
              </div>
              {item.submittedAnswer ? (
                <p className="text-muted text-sm">Sen: {item.submittedAnswer}</p>
              ) : null}
              {item.correctAnswer ? (
                <p className="text-muted text-sm">Doğru cevap: {item.correctAnswer}</p>
              ) : null}
              {sessionId ? <ReportControls sessionId={sessionId} item={item} /> : null}
            </li>
          ))}
        </ul>
      </main>
    );
  }

  const remaining = startedAt ? remainingSeconds(startedAt, GAME_DURATION_MS, now) : 0;
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");
  const currentClue = selectedLetter ? questionsByLetter.get(selectedLetter)?.clue : null;

  return (
    <GameScreen
      minutes={minutes}
      seconds={seconds}
      muted={muted}
      onToggleMuted={() => {
        const next = !muted;
        setMuted(next);
        setMutedState(next);
      }}
      ring={ring}
      onSelectLetter={handleSelectLetter}
      compact={compact}
      trackRef={trackRef}
      answerForm={
        selectedLetter && currentClue
          ? {
              clue: currentClue,
              answerText,
              onAnswerChange: setAnswerText,
              onResolve: resolveCurrent,
              inputRef,
              flight,
              pending,
              error: errorMessage,
            }
          : null
      }
      finishFailure={
        finishState.failed
          ? {
              message: FINISH_REQUEST_FAILED_MESSAGE,
              busy: finishState.busy,
              onRetry: () => void finishGame("manual"),
            }
          : null
      }
    />
  );
}

/** Yalnızca BAŞARILI istekte çağrılır; başarısız istekte hiçbir ses çalmaz. */
function playOutcome(outcome: AnswerOutcome) {
  if (outcome === "correct") playCorrect();
  else if (outcome === "wrong") playWrong();
  else playPass();
}

const OUTCOME_LABELS: Record<AnswerKeyItem["outcome"], string> = {
  correct: "Doğru",
  wrong: "Yanlış",
  passed: "Pas geçildi",
  unanswered: "Cevaplanmadı",
};

/** Renk tek başına ayırt edici olmasın diye her outcome'un metin etiketi de var. */
function outcomeLabelClass(outcome: AnswerKeyItem["outcome"]): string {
  const base = "text-sm font-semibold";
  switch (outcome) {
    case "correct":
      return `${base} text-success`;
    case "wrong":
      return `${base} text-danger`;
    case "passed":
    case "unanswered":
      return `${base} text-muted`;
  }
}
