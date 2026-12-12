import { compareByAlphabet, TURKISH_ALPHABET, type Alphabet } from "./alphabet";
import type { GameAnswerOutcome } from "./answer";

export type SessionSummary = {
  correctCount: number;
  wrongCount: number;
  passCount: number;
};

export function summarizeSession(
  answers: { outcome: GameAnswerOutcome }[],
): SessionSummary {
  const summary: SessionSummary = { correctCount: 0, wrongCount: 0, passCount: 0 };

  for (const { outcome } of answers) {
    if (outcome === "correct") summary.correctCount++;
    else if (outcome === "wrong") summary.wrongCount++;
    else if (outcome === "passed") summary.passCount++;
  }

  return summary;
}

export type AnswerRow = {
  letter: string;
  questionId: number;
  clue: string;
  outcome: GameAnswerOutcome;
  submittedAnswer: string | null;
};

export type AcceptedAnswerRow = {
  questionId: number;
  answerText: string;
  isCanonical: boolean;
};

export type AnswerKeyItem = {
  letter: string;
  questionId: number;
  clue: string;
  outcome: GameAnswerOutcome;
  submittedAnswer: string | null;
  correctAnswer: string | null;
};

/**
 * Sonuç ekranının cevap anahtarı: her harf için oyuncunun yazdığı ham
 * cevap, sonucu ve kanonik doğru cevap. Oturumun dilinin alfabe sırasında döner.
 */
export function buildAnswerKey(
  rows: AnswerRow[],
  accepted: AcceptedAnswerRow[],
  alphabet: Alphabet = TURKISH_ALPHABET,
): AnswerKeyItem[] {
  const acceptedByQuestion = new Map<number, AcceptedAnswerRow[]>();
  for (const a of accepted) {
    const list = acceptedByQuestion.get(a.questionId) ?? [];
    list.push(a);
    acceptedByQuestion.set(a.questionId, list);
  }

  return rows
    .slice()
    .sort((a, b) => compareByAlphabet(a.letter, b.letter, alphabet))
    .map((r) => {
      const list = acceptedByQuestion.get(r.questionId) ?? [];
      const canonical = list.find((a) => a.isCanonical) ?? list[0];

      return {
        letter: r.letter,
        questionId: r.questionId,
        clue: r.clue,
        outcome: r.outcome,
        submittedAnswer: r.submittedAnswer,
        correctAnswer: canonical?.answerText ?? null,
      };
    });
}
