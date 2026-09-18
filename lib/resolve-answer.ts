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
import { isComplete, markOutcome, pickNextLetter, selectLetter, type RingState } from "./ring";
import type { AnswerOutcome, SubmitAnswerRequest, SubmitResult } from "./submit-answer";

export const ANSWER_REQUEST_FAILED_MESSAGE = "Cevap gönderilemedi. Tekrar dene.";

/** O anki render'ın gördüğü oyun durumu. */
export type ResolveContext = {
  sessionId: number | null;
  selectedLetter: string | null;
  ring: RingState;
  alphabet: readonly string[];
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
    actions.setError(ANSWER_REQUEST_FAILED_MESSAGE);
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
