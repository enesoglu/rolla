/**
 * Cevap normalizasyonu — TEK KAYNAK.
 *
 * Bu fonksiyon iki yerde kullanılır ve İKİSİNDE DE AYNI OLMAK ZORUNDADIR:
 *   1. Soruları içeri alırken (db/seed.ts) — accepted_answers.normalized_answer
 *   2. Oyun sırasında sunucuda oyuncunun cevabını eşleştirirken
 *
 * İki yerde ayrı yazılırsa zamanla kayar ve doğru cevaplar yanlış sayılmaya
 * başlar — bulunması en zor hata sınıfından biri. O yüzden burada tek kopya.
 *
 * Kural: Türkçe harfler ASCII karşılığına iner, büyük/küçük harf ve boşluk
 * önemsizdir. "baş üstüne" cevabı "başüstüne" yazılarak da doğru sayılır:
 * boşluklar atılır.
 */

/**
 * "Çekiç" -> "cekic" · "BAŞ ÜSTÜNE" -> "basustune" · "Işık" -> "isik"
 */
export function normalizeAnswer(input: string): string {
  if (!input) return "";

  return (
    input
      // Türkçe noktalı/noktasız i ayrımı Unicode küçültmesinden ÖNCE çözülür.
      // ('İ'.toLowerCase() birleşen nokta bırakır, 'I'.toLowerCase() 'i' verir
      // ama biz ı ve i'yi zaten birleştiriyoruz.)
      .replace(/[İIı]/g, "i")
      .toLocaleLowerCase("tr-TR")
      // NFD ayrıştırması ç/ğ/ö/ş/ü ve â/î/û'yu taban harf + birleşen işarete
      // böler; birleşenleri atınca c/g/o/s/u/a/i/u kalır.
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "")
      // Geriye kalan her şey (boşluk, tire, kesme işareti, noktalama) atılır.
      .replace(/[^a-z0-9]/g, "")
  );
}

/** Aynı cevabın iki yazımı oyun açısından aynı mı? */
export function answersMatch(a: string, b: string): boolean {
  const na = normalizeAnswer(a);
  return na.length > 0 && na === normalizeAnswer(b);
}
