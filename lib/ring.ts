/**
 * Harf halkasının istemci tarafı durum makinesi. Sunucudaki resolveOutcome
 * ile aynı ilke: correct/wrong terminaldir, ona dokunan her işlem no-op'tur.
 */

export type LetterStatus = "idle" | "active" | "correct" | "wrong" | "passed";
export type RingState = Record<string, LetterStatus>;

export function createRing(letters: string[]): RingState {
  return Object.fromEntries(letters.map((letter) => [letter, "idle"]));
}

function isTerminal(status: LetterStatus | undefined): boolean {
  return status === "correct" || status === "wrong";
}

/** Seçilen harf "active" olur, önceki "active" harf "idle"e döner. */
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

/** Tüm harfler terminal (correct/wrong) olunca oyun biter — passed olan varsa hâlâ sürer. */
export function isComplete(ring: RingState): boolean {
  return Object.values(ring).every(isTerminal);
}

/**
 * `from`'dan başlayıp alfabe sırasında döner, ilk idle/passed (terminal
 * olmayan, oynanabilir) harfi döner. Hiçbiri kalmadıysa null.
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
