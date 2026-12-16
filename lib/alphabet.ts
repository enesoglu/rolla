/**
 * Alphabets for the game rings — SINGLE SOURCE OF TRUTH. `db/schema.ts` derives
 * its letter-scope CHECK constraint from here so the two cannot drift.
 * JavaScript's default string sort is wrong for Turkish (code-point order puts
 * 'ç' after 'z') and `localeCompare` varies across environments, so all
 * letter ordering compares array indices here.
 *
 * Turkish scope: 26 letters (excluding ğ, ı, j, x, w, q).
 * English scope: 25 letters (a–z excluding x; see tools/wn_refine.py
 * EN_ALPHABET — not enough words starting with x).
 */
export const TURKISH_ALPHABET = [
  "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
  "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
] as const;

export const ENGLISH_ALPHABET = [
  "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o",
  "p", "q", "r", "s", "t", "u", "v", "w", "y", "z",
] as const;

/** Parameter for alphabet-order comparisons; both rings share this interface. */
export type Alphabet = readonly string[];

/** Ring alphabet per locale; keys match the `locale` enum in db/schema.ts. */
export const ALPHABETS = { tr: TURKISH_ALPHABET, en: ENGLISH_ALPHABET } as const;

export function alphabetIndex(letter: string, alphabet: Alphabet = TURKISH_ALPHABET): number {
  return alphabet.indexOf(letter);
}

export function compareByAlphabet(
  a: string,
  b: string,
  alphabet: Alphabet = TURKISH_ALPHABET,
): number {
  return alphabetIndex(a, alphabet) - alphabetIndex(b, alphabet);
}
