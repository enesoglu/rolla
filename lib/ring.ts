/**
 * Harf halkasının istemci tarafı durum makinesi. Sunucudaki resolveOutcome
 * ile aynı ilke: correct/wrong terminaldir, ona dokunan her işlem no-op'tur.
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

/**
 * Oyun sırasındaki canlı sayaçlar: halkada şu an correct / wrong / passed
 * görünen harflerin sayısı. Elde olan halka durumundan türetilir, yeni istek
 * atmaz. Şekil, bitiş ekranındaki SessionSummary ile aynı.
 *
 * Sayaç HALKADA GÖRÜNENİ yansıtır: aktif (o an üzerinde çalışılan) harf
 * hiçbir sayaca girmez. Bu yüzden daha önce pas geçilmiş bir harfe dönüldüğünde
 * — selectLetter onu "active" yapar — o harf cevaplanana ya da yeniden pas
 * geçilene kadar Pas'tan düşer. Sunucunun bitiş sayımı (summarizeSession)
 * bu harfi hâlâ pas sayar; oyun tam o anda biterse fark en fazla bir harftir.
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
