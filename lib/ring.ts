/**
 * Client-side state machine for the letter ring. Mirrors `resolveOutcome` on
 * the server: `correct`/`wrong` are terminal and any operation on them is a
 * no-op.
 */

import type { SessionSummary } from "./session";

export type LetterStatus = "idle" | "active" | "correct" | "wrong" | "passed";
export type RingState = Record<string, LetterStatus>;

export function createRing(letters: string[]): RingState {
  return Object.fromEntries(letters.map((letter) => [letter, "idle"]));
}

function isTerminal(status: LetterStatus | undefined): boolean {
  return status === "correct" || status === "wrong";
}

/** Selected letter becomes "active"; the previous "active" letter returns to "idle". */
export function selectLetter(ring: RingState, letter: string): RingState {
  if (isTerminal(ring[letter]) || ring[letter] === undefined) return ring;

  const next: RingState = {};
  for (const [l, status] of Object.entries(ring)) {
    next[l] = status === "active" ? "idle" : status;
  }
  next[letter] = "active";
  return next;
}

export function markOutcome(
  ring: RingState,
  letter: string,
  outcome: "correct" | "wrong" | "passed",
): RingState {
  if (isTerminal(ring[letter]) || ring[letter] === undefined) return ring;

  return { ...ring, [letter]: outcome };
}

/** The game ends when all letters are terminal (`correct`/`wrong`). */
export function isComplete(ring: RingState): boolean {
  return Object.values(ring).every(isTerminal);
}

/**
 * Advances from `from` in alphabet order and returns the first playable
 * (`idle`/`passed`) letter, or `null` if none remain.
 */
export function pickNextLetter(
  ring: RingState,
  alphabet: readonly string[],
  from: string | null,
): string | null {
  const startIndex = from ? alphabet.indexOf(from) : -1;
  for (let i = 1; i <= alphabet.length; i++) {
    const letter = alphabet[(startIndex + i) % alphabet.length];
    if (ring[letter] === "idle" || ring[letter] === "passed") return letter;
  }
  return null;
}

/**
 * Live in-game counters derived from the ring's visible letter states.
 * Matches `SessionSummary` on the results screen. Note that the currently
 * active letter is excluded until resolved/passed again.
 */
export function tallyRing(ring: RingState): SessionSummary {
  const tally: SessionSummary = { correctCount: 0, wrongCount: 0, passCount: 0 };

  for (const status of Object.values(ring)) {
    if (status === "correct") tally.correctCount++;
    else if (status === "wrong") tally.wrongCount++;
    else if (status === "passed") tally.passCount++;
  }

  return tally;
}
