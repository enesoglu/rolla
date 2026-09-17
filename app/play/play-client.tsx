"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { GAME_DURATION_MS, isExpired, remainingSeconds } from "../../lib/countdown";
import {
  createRing,
  isComplete,
  markOutcome,
  pickNextLetter,
  selectLetter,
  type RingState,
} from "../../lib/ring";

const ALPHABET = [
  "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
  "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
];

type GameQuestion = { questionId: number; letter: string; clue: string };
type QuestionInfo = { questionId: number; clue: string };
type AnswerOutcome = "correct" | "wrong" | "passed";
type FinishResult = {
  correctCount: number;
  wrongCount: number;
  passCount: number;
  answerKey: { letter: string; clue: string; acceptedAnswers: string[] }[];
};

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
  const inputRef = useRef<HTMLInputElement>(null);
  const finishingRef = useRef(false);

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
        void finishGame();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [phase, startedAt]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [selectedLetter]);

  async function finishGame() {
    if (finishingRef.current || !sessionId) return;
    finishingRef.current = true;

    const res = await fetch("/api/game/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    });
    const data: FinishResult = await res.json();
    setFinishResult(data);
    setPhase("finished");
  }

  async function resolveCurrent(answer: string) {
    if (!selectedLetter || !sessionId) return;
    const question = questionsByLetter.get(selectedLetter);
    if (!question) return;

    const res = await fetch("/api/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, questionId: question.questionId, answer }),
    });
    const { outcome } = (await res.json()) as { outcome: AnswerOutcome };

    const resolvedRing = markOutcome(ring, selectedLetter, outcome);
    setAnswerText("");

    if (isComplete(resolvedRing)) {
      setRing(resolvedRing);
      setSelectedLetter(null);
      void finishGame();
      return;
    }

    const nextLetter = pickNextLetter(resolvedRing, ALPHABET, selectedLetter);
    setRing(nextLetter ? selectLetter(resolvedRing, nextLetter) : resolvedRing);
    setSelectedLetter(nextLetter);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void resolveCurrent(answerText);
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      // Tarayıcının varsayılan Tab davranışı odağı bir sonraki elemana taşır;
      // burada Tab'ı pas geçme kısayolu olarak kullanıyoruz, odak kutuda kalır.
      e.preventDefault();
      void resolveCurrent("");
    }
  }

  function handleSelectLetter(letter: string) {
    if (ring[letter] === undefined) return;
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
              <strong>{item.letter.toUpperCase()}</strong> — {item.clue}
              <br />
              <span className="text-muted">{item.acceptedAnswers.join(", ")}</span>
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
    <main className="flex min-h-screen flex-col items-center gap-lg p-lg">
      <div className="text-2xl font-bold">
        {minutes}:{seconds}
      </div>

      <div className="flex flex-wrap justify-center gap-xs" role="list" aria-label="Harf halkası">
        {ALPHABET.map((letter) => (
          <button
            key={letter}
            type="button"
            disabled={ring[letter] === undefined}
            onClick={() => handleSelectLetter(letter)}
            className={ringButtonClass(ring[letter])}
            aria-current={ring[letter] === "active"}
          >
            {letter.toUpperCase()}
          </button>
        ))}
      </div>

      {selectedLetter && currentClue ? (
        <form onSubmit={handleSubmit} className="flex w-full max-w-field flex-col items-center gap-sm">
          <p className="text-center">{currentClue}</p>
          <input
            ref={inputRef}
            value={answerText}
            onChange={(e) => setAnswerText(e.target.value)}
            onKeyDown={handleInputKeyDown}
            className="w-full rounded-md border border-border p-sm"
            autoComplete="off"
          />
        </form>
      ) : (
        <p>Sıradaki harf yok.</p>
      )}
    </main>
  );
}

function ringButtonClass(status: RingState[string] | undefined): string {
  const base = "rounded-sm p-sm";
  switch (status) {
    case "active":
      return `${base} bg-accent text-accent-foreground`;
    case "correct":
      return `${base} bg-success text-accent-foreground`;
    case "wrong":
      return `${base} bg-danger text-accent-foreground`;
    case "passed":
      return `${base} bg-muted text-accent-foreground`;
    case "idle":
      return `${base} bg-surface text-foreground border border-border`;
    default:
      return `${base} bg-surface text-muted opacity-40`;
  }
}
