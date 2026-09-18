/**
 * Oyunu bitirme isteğinin istemci tarafı. Hata yolu cevap isteğiyle AYNI kod
 * (lib/post-json.ts): OK olmayan yanıt, ağ hatası, 10 sn zaman aşımı, bozuk gövde.
 *
 * Eskiden `finishGame` `res.ok`'a hiç bakmıyor, zaman aşımı yoktu ve gövdeyi
 * doğrulamadan kullanıyordu; başarısız bir istekten sonra oyun "bitiriliyor"
 * durumunda sonsuza dek asılı kalıyordu — cevap isteği hatasından daha ağır:
 * orada oyuncu bir soruyu, burada beş dakikalık oyunun tamamını kaybediyordu.
 */
import { postJson, type RequestFailure, type RequestOptions } from "./post-json";
import type { AnswerKeyItem, SessionSummary } from "./session";

/** Sonuç ekranının okuduğu alanlar; sunucu yanıtı bunun üst kümesi. */
export type FinishResult = SessionSummary & { answerKey: AnswerKeyItem[] };

export type SubmitFinishResult = { ok: true; result: FinishResult } | RequestFailure;

const OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed", "unanswered"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

function isAnswerKeyItem(value: unknown): value is AnswerKeyItem {
  return (
    isObject(value) &&
    typeof value.letter === "string" &&
    typeof value.questionId === "number" &&
    typeof value.clue === "string" &&
    OUTCOMES.includes(value.outcome) &&
    isNullableString(value.submittedAnswer) &&
    isNullableString(value.correctAnswer)
  );
}

/**
 * Yalnızca sonuç ekranının gerçekten okuduğu alanları doğrular. 2xx gelip gövdesi
 * bozuk olan yanıt (ör. bir proxy'nin HTML hata sayfası) sonuç ekranını
 * çökertmesin, başarısızlık sayılıp tekrar denensin.
 */
export function parseFinishResult(json: unknown): FinishResult | null {
  if (!isObject(json)) return null;

  const { correctCount, wrongCount, passCount, answerKey } = json;
  if (!isCount(correctCount) || !isCount(wrongCount) || !isCount(passCount)) return null;
  if (!Array.isArray(answerKey) || !answerKey.every(isAnswerKeyItem)) return null;

  return json as FinishResult;
}

export async function submitFinish(
  sessionId: number,
  options: RequestOptions = {},
): Promise<SubmitFinishResult> {
  const result = await postJson("/api/game/finish", { sessionId }, parseFinishResult, options);
  return result.ok ? { ok: true, result: result.value } : result;
}
