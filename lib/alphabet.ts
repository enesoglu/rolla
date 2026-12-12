/**
 * Oyun halkalarının alfabeleri — TEK KAYNAK. `db/schema.ts`'teki harf kapsamı
 * CHECK'i de buradan türetilir, iki taraf ayrı yazılırsa kayar. JavaScript'in
 * varsayılan string sıralaması Türkçe için yanlıştır (kod noktasında 'ç' 'z'den
 * sonra gelir), `localeCompare` da kurulum farklarına açıktır. Harf sırası
 * gereken her yer bu dizilerden indeks karşılaştırmasıyla sıralar.
 *
 * Türkçe kapsam 26 harf: ğ, ı, j, x, w, q hariç (bkz. Türkçe alfabe kapsamı).
 * İngilizce kapsam 25 harf: a–z'den x hariç (bkz. tools/wn_refine.py
 * EN_ALPHABET — x ile başlayan kelime havuzu oyuna yeterli değil).
 */
export const TURKISH_ALPHABET = [
  "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
  "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
] as const;

export const ENGLISH_ALPHABET = [
  "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o",
  "p", "q", "r", "s", "t", "u", "v", "w", "y", "z",
] as const;

/** Harf sırası karşılaştırmalarının parametresi; iki halka da aynı arayüzü kullanır. */
export type Alphabet = readonly string[];

/** Bir dilin halkası. Anahtarlar db/schema.ts'teki locale enum'uyla aynıdır. */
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
