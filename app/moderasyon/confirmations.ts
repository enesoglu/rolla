/**
 * What the confirmation panel says before a destructive action. Turkish, because
 * it is UI text. Pure functions of the numbers and names they are given, so the
 * panel can only say what the flow will actually send.
 */
import type { PullTarget } from "../../lib/resolve-report";
import { formatLetter, QUESTION_STATUS_LABELS } from "./labels";

/**
 * Pulling a question: which question, which status, and how many pending
 * reports close with it. The number is the point: "3 şikâyet kapanacak" and "1
 * şikâyet kapanacak" are different decisions.
 */
export function pullConfirmation(input: {
  letter: string;
  clue: string;
  target: PullTarget;
  closeCount: number;
}): string {
  const { letter, clue, target, closeCount } = input;

  return (
    `“${formatLetter(letter)} — ${clue}” sorusu “${QUESTION_STATUS_LABELS[target]}” durumuna ` +
    `çekilecek ve ${closeCount} bekleyen şikâyet kapanacak. Bu işlem şimdilik geri alınamaz.`
  );
}
