/**
 * Türkçe alfabe sırası — TEK KAYNAK. JavaScript'in varsayılan string
 * sıralaması Türkçe için yanlıştır (kod noktasında 'ç' 'z'den sonra gelir),
 * `localeCompare` da kurulum farklarına açıktır. Harf sırası gereken her
 * yer bu diziden indeks karşılaştırmasıyla sıralar.
 *
 * Kapsam 26 harf: ğ, ı, j, x, w, q hariç (bkz. db/schema.ts questions.letter).
 */
export const TURKISH_ALPHABET = [
  "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
  "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
] as const;

export function alphabetIndex(letter: string): number {
  return TURKISH_ALPHABET.indexOf(letter as (typeof TURKISH_ALPHABET)[number]);
}

export function compareByAlphabet(a: string, b: string): number {
  return alphabetIndex(a) - alphabetIndex(b);
}
