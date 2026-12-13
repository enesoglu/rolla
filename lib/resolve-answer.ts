/**
 * Bir cevabı/pası işleyen akış: isteği at, sonuca göre halkayı ilerlet. PlayClient
 * hook kullandığı için düz testte çalıştırılamıyor; akışın kendisi burada,
 * state ve yan etkiler `actions` ile enjekte ediliyor.
 *
 * Başarısız istekte (OK olmayan yanıt, ağ hatası, zaman aşımı, bozuk gövde):
 *  - harf İLERLEMEZ, halka değişmez (sayaçlar halkadan türediği için artmaz),
 *  - ses ÇALMAZ (ne doğru/yanlış/pas sesi, ne de ayrı bir hata sesi),
 *  - yazılan cevap kutuda KALIR, oyuncu aynı soruyu tekrar dener,
 *  - kısa bir hata mesajı gösterilir.
 * Eskiden OK olmayan yanıt pas gibi işleniyordu: sunucu hiçbir şey kaydetmemişken
 * harf ilerliyor, oyuncu soruyu kaybediyordu ve istatistik hiç görmüyordu.
 *
 * Bu fonksiyon başarısızlıkta FIRLATMAZ, normal döner: çağıran `single-flight`
 * kilidi bu yüzden (ve ayrıca finally ile) mutlaka açılır.
 */
import { isEndGameCommand } from "./answer";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "./texts";
import { isComplete, markOutcome, pickNextLetter, selectLetter, type RingState } from "./ring";
import type { AnswerOutcome, SubmitAnswerRequest, SubmitResult } from "./submit-answer";

export const ANSWER_REQUEST_FAILED_MESSAGE = TEXTS.tr.game.answerFailed;

/**
 * Hız limiti (429) mesajı — başarısızlıkların TEK türü ki "ne zaman tekrar
 * denenecek" bilinir: sunucu `Retry-After` ile söyler, istemci aynen taşır
 * (lib/post-json.ts `retryAfterSeconds`). Cümleyi tek küçük işlev kurar;
 * moderasyon paneli de aynı kaynaktan okur (app/moderasyon/resolve-messages),
 * iki ekran ileride ayrışmasın.
 */
export function rateLimitedMessage(
  retryAfterSeconds: number,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return TEXTS[locale].game.rateLimited(retryAfterSeconds);
}

/** O anki render'ın gördüğü oyun durumu. */
export type ResolveContext = {
  sessionId: number | null;
  selectedLetter: string | null;
  ring: RingState;
  alphabet: readonly string[];
  /** Hata metinlerinin dili; verilmezse Türkçe. */
  locale?: Locale;
  questionIdForLetter: (letter: string) => number | undefined;
};

export type ResolveActions = {
  submit: (request: SubmitAnswerRequest) => Promise<SubmitResult>;
  playOutcome: (outcome: AnswerOutcome) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setAnswerText: (text: string) => void;
  setError: (message: string | null) => void;
  finishGame: () => void;
};

export async function resolveAnswer(
  ctx: ResolveContext,
  actions: ResolveActions,
  answer: string,
): Promise<void> {
  const { selectedLetter, sessionId } = ctx;
  if (!selectedLetter || !sessionId) return;

  // "bitir" yazıp göndermek cevap olarak işlenmez,
  // oturumu doğrudan bitirir.
  if (isEndGameCommand(answer)) {
    actions.finishGame();
    return;
  }

  const questionId = ctx.questionIdForLetter(selectedLetter);
  if (questionId === undefined) return;

  // Yeni deneme eski hatayı siler; başarısız olursa aşağıda yeniden konur.
  actions.setError(null);

  const result = await actions.submit({ sessionId, questionId, answer });

  if (!result.ok) {
    // Harf ilerlemez, ses çalmaz, cevap kutuda kalır — hız limiti de dahil
    // her başarısızlıkta. Mesajı ayıran tek şey: 429'da beklenecek süre
    // sunucudan geldiği için söylenir, ötekiler kısa mesajda kalır.
    const locale = ctx.locale ?? DEFAULT_LOCALE;
    actions.setError(
      result.retryAfterSeconds === undefined
        ? TEXTS[locale].game.answerFailed
        : rateLimitedMessage(result.retryAfterSeconds, locale),
    );
    return;
  }

  actions.playOutcome(result.outcome);

  const resolvedRing = markOutcome(ctx.ring, selectedLetter, result.outcome);
  actions.setAnswerText("");

  if (isComplete(resolvedRing)) {
    actions.setRing(resolvedRing);
    actions.setSelectedLetter(null);
    actions.finishGame();
    return;
  }

  const nextLetter = pickNextLetter(resolvedRing, ctx.alphabet, selectedLetter);
  actions.setRing(nextLetter ? selectLetter(resolvedRing, nextLetter) : resolvedRing);
  actions.setSelectedLetter(nextLetter);
}
