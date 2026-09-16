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
