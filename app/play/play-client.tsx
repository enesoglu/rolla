"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { isEndGameCommand } from "../../lib/answer";
import { TURKISH_ALPHABET as ALPHABET } from "../../lib/alphabet";
import { GAME_DURATION_MS, isExpired, remainingSeconds } from "../../lib/countdown";
import {
  createRing,
  isComplete,
  markOutcome,
  pickNextLetter,
  selectLetter,
  type RingState,
} from "../../lib/ring";
import { isMuted, playCorrect, playPass, playWrong, primeAudioContext, setMuted } from "../../lib/sound";

type GameQuestion = { questionId: number; letter: string; clue: string };
type QuestionInfo = { questionId: number; clue: string };
type AnswerOutcome = "correct" | "wrong" | "passed";
type AnswerKeyItem = {
  letter: string;
  questionId: number;
  clue: string;
  outcome: AnswerOutcome | "unanswered";
  submittedAnswer: string | null;
  correctAnswer: string | null;
};
type FinishResult = {
  correctCount: number;
  wrongCount: number;
  passCount: number;
  answerKey: AnswerKeyItem[];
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
  const [muted, setMutedState] = useState(() => isMuted());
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

    // "bitir" yazıp göndermek cevap olarak işlenmez,
    // oturumu doğrudan bitirir.
    if (isEndGameCommand(answer)) {
      void finishGame();
      return;
    }

    const question = questionsByLetter.get(selectedLetter);
    if (!question) return;

    const res = await fetch("/api/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, questionId: question.questionId, answer }),
    });
    const { outcome } = (await res.json()) as { outcome: AnswerOutcome };

    if (outcome === "correct") playCorrect();
    else if (outcome === "wrong") playWrong();
    else playPass();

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
    // Safari/iOS, AudioContext.resume()'un gerçek jest handler'ının senkron
    // çağrı yığınında olmasını istiyor — burada, herhangi bir await'ten önce.
    primeAudioContext();

    if (e.key === "Tab") {
      // Tarayıcının varsayılan Tab davranışı odağı bir sonraki elemana taşır;
      // burada Tab'ı pas geçme kısayolu olarak kullanıyoruz, odak kutuda kalır.
      e.preventDefault();
      void resolveCurrent("");
    }
  }

  function handleSelectLetter(letter: string) {
    primeAudioContext();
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
    <main className="flex min-h-screen flex-col items-center gap-lg p-lg">
      <div className="flex items-center gap-md">
        <div className="text-2xl font-bold">
          {minutes}:{seconds}
        </div>
        <button
          type="button"
          onClick={() => {
            const next = !muted;
            setMuted(next);
            setMutedState(next);
          }}
          className="text-muted text-sm underline"
        >
          {muted ? "Sesi aç" : "Sesi kapat"}
        </button>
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
            {letter.toLocaleUpperCase("tr-TR")}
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

type ReportType = "alt_answer_valid" | "bad_clue" | "wrong_answer" | "inappropriate";

const REPORT_LABELS: Record<ReportType, string> = {
  alt_answer_valid: "Yazdığım da doğruydu",
  wrong_answer: "Kabul edilen cevap yanlış",
  bad_clue: "Soru bozuk veya anlaşılmıyor",
  inappropriate: "Uygunsuz içerik",
};

/** bad_clue ve inappropriate dışında not istemiyoruz; diğerinde yazacak bir şey yok. */
const TYPES_WITH_NOTE: ReportType[] = ["bad_clue", "inappropriate"];

function ReportControls({
  sessionId,
  item,
}: {
  sessionId: number;
  item: AnswerKeyItem;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ReportType | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  /**
   * "Yazdığım da doğruydu" ancak gerçekten bir şey yazıp yanlış sayıldıysa
   * anlamlı. Pas geçilen veya boş bırakılan soruda itiraz edecek cevap yok.
   */
  const canClaimAnswer = item.outcome === "wrong" && Boolean(item.submittedAnswer);
  const options = (Object.keys(REPORT_LABELS) as ReportType[]).filter(
    (t) => t !== "alt_answer_valid" || canClaimAnswer,
  );

  async function send() {
    if (!type) return;
    setState("sending");
    const res = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        questionId: item.questionId,
        type,
        note: TYPES_WITH_NOTE.includes(type) ? note : undefined,
      }),
    });
    setState(res.ok ? "done" : "error");
  }

  if (state === "done") {
    return <p className="text-muted text-sm">Bildirildi, teşekkürler.</p>;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-muted text-sm underline"
      >
        Bir sorun mu var?
      </button>
    );
  }

  return (
    <div className="mt-sm flex flex-col gap-xs">
      {options.map((t) => (
        <label key={t} className="flex items-center gap-xs text-sm">
          <input
            type="radio"
            name={`report-${item.questionId}`}
            checked={type === t}
            onChange={() => setType(t)}
          />
          {REPORT_LABELS[t]}
        </label>
      ))}

      {type && TYPES_WITH_NOTE.includes(type) ? (
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={2}
          placeholder="Kısaca ne sorunlu? (isteğe bağlı)"
          className="rounded-md border border-border p-xs text-sm"
        />
      ) : null}

      <div className="flex gap-xs">
        <button
          type="button"
          disabled={!type || state === "sending"}
          onClick={send}
          className="rounded-md bg-accent px-sm py-xs text-sm text-accent-foreground disabled:opacity-40"
        >
          Gönder
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-muted px-sm py-xs text-sm underline"
        >
          Vazgeç
        </button>
      </div>

      {state === "error" ? (
        <p className="text-danger text-sm">Gönderilemedi, tekrar dener misin?</p>
      ) : null}
    </div>
  );
}
