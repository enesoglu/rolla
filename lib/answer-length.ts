/**
 * Gönderilebilecek en uzun cevap. Route (app/api/answer) ve cevap kutusu
 * (app/play/answer-form) AYNI sabitten okur: kutu daha uzununu yazdırmaz,
 * sunucu daha uzununu reddeder. İki ayrı sayı olsaydı oyuncu, sunucunun
 * garanti reddedeceği bir cevabı yazar da bir türlü gönderemezdi.
 *
 * İki taraf aynı SAYIYI, farklı BİRİMİ sayar: sunucu KARAKTER (Unicode kod
 * noktası) sayar — 100 emoji Postgres'e 100 karakterdir — kutunun
 * `maxLength`'i UTF-16 birimi sayar, 100 emoji ona 200'dür. Kutu bu yüzden
 * sert olan taraf: 100 emoji yazımı 50'te kesilir ama sunucunun asla
 * reddetmeyeceği cevaplar için tek kayıp budur; tersi yönde kayıp yok.
 * Sunucu tarafında kesme de yok: budanmış cevap, cevap değil.
 */
export const ANSWER_MAX_LENGTH = 100;

/** Uzun mu — sayaç limitte durur, koca bir gövde ek maliyet çıkarmaz. */
export function isAnswerTooLong(answer: string): boolean {
  let characters = 0;
  for (const _character of answer) {
    characters++;
    if (characters > ANSWER_MAX_LENGTH) return true;
  }
  return false;
}
