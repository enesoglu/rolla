/**
 * Answer matching and game state machine. Normalization goes through a SINGLE
 * SOURCE (`db/normalize.ts#normalizeAnswer`); no second copy is written here.
 */
import { normalizeAnswer } from "../db/normalize";
import { DEFAULT_LOCALE, type Locale } from "./texts";

export type GameAnswerOutcome = "correct" | "wrong" | "passed" | "unanswered";

export function matchAnswer(
  submitted: string,
  acceptedNormalized: ReadonlySet<string>,
): boolean {
  const normalized = normalizeAnswer(submitted);
  return normalized.length > 0 && acceptedNormalized.has(normalized);
}

const END_GAME_COMMANDS: Record<Locale, string> = {
  tr: normalizeAnswer("bitir"),
  en: normalizeAnswer("finish"),
};

/**
 * Typing the end-game command ("bitir" in Turkish, "finish" in English) ends
 * the session early. If a question's actual answer were that word, this rule
 * shadows it — an acceptable trade-off.
 */
export function isEndGameCommand(rawInput: string, locale: Locale = DEFAULT_LOCALE): boolean {
  return normalizeAnswer(rawInput) === END_GAME_COMMANDS[locale];
}

/**
 * Non-terminal outcomes that `resolveOutcome` allows overwriting.
 * Guarded DB UPDATEs in `lib/record-answer.ts` use the same set;
 * `answer.test.ts` verifies the two stay in sync.
 */
export const OPEN_OUTCOMES = ["unanswered", "passed"] as const satisfies readonly GameAnswerOutcome[];

export type ResolveAction = { type: "pass" } | { type: "answer"; isCorrect: boolean };

export type ResolveResult =
  | { allowed: true; outcome: GameAnswerOutcome }
  | { allowed: false; outcome: GameAnswerOutcome; reason: "already_resolved" };

/**
 * unanswered|passed -> passed (pass)
 * unanswered|passed -> correct|wrong (answer, terminal)
 * correct|wrong -> * rejected: a question cannot be answered twice.
 */
export function resolveOutcome(
  currentOutcome: GameAnswerOutcome,
  action: ResolveAction,
): ResolveResult {
  if (currentOutcome === "correct" || currentOutcome === "wrong") {
    return { allowed: false, outcome: currentOutcome, reason: "already_resolved" };
  }

  if (action.type === "pass") {
    return { allowed: true, outcome: "passed" };
  }

  return { allowed: true, outcome: action.isCorrect ? "correct" : "wrong" };
}
