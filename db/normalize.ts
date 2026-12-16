/**
 * Answer normalization — single source of truth.
 *
 * Used in two places that MUST stay identical:
 *   1. Importing clues into accepted_answers.normalized_answer (db/seed.ts, db/sync-clues.ts)
 *   2. Matching a player's submitted answer on the server
 *
 * Turkish dotted/dotless i, diacritics, case, spaces, and punctuation are folded
 * so "baş üstüne" and "BASUSTUNE" normalize identically.
 */

/**
 * "Çekiç" -> "cekic", "BAŞ ÜSTÜNE" -> "basustune", "Işık" -> "isik"
 */
export function normalizeAnswer(input: string): string {
  if (!input) return "";

  return (
    input
      // Fold Turkish dotted/dotless i before NFD decomposition and lowercasing.
      .replace(/[İIı]/g, "i")
      .toLocaleLowerCase("tr-TR")
      // NFD splits ç/ğ/ö/ş/ü and â/î/û into base letter + combining marks.
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "")
      // Strip whitespace, hyphens, apostrophes, and punctuation.
      .replace(/[^a-z0-9]/g, "")
  );
}

/** Returns true when two raw answers normalize to the same non-empty string. */
export function answersMatch(a: string, b: string): boolean {
  const na = normalizeAnswer(a);
  return na.length > 0 && na === normalizeAnswer(b);
}
