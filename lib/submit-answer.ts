/**
 * Cevap/pas isteğinin istemci tarafı. Hata yolu (OK olmayan yanıt, ağ hatası,
 * 10 sn zaman aşımı, bozuk gövde) lib/post-json.ts'te ve oyunu bitirme isteğiyle
 * ORTAK; burada yalnızca cevabın geçerli bir `outcome` taşıdığı doğrulanır.
 *
 * Eskiden OK olmayan bir yanıt (401/404/500) `outcome`suz bir gövde döndürüyor
 * ve pas gibi işleniyordu — sunucu hiçbir şey kaydetmemişken harf ilerliyordu.
 *
 * Yeniden denemek güvenli: sunucu aynı soruyu iki kez sonuçlandırmaz, tekrar
 * gelen istek saklanan sonucu döner (lib/record-answer.ts).
 */
import {
  postJson,
  REQUEST_TIMEOUT_MS,
  type RequestFailure,
  type RequestFailureReason,
  type RequestOptions,
} from "./post-json";

export type AnswerOutcome = "correct" | "wrong" | "passed";

export type SubmitAnswerRequest = {
  sessionId: number;
  questionId: number;
  answer: string;
};

export type SubmitFailureReason = RequestFailureReason;

export type SubmitResult = { ok: true; outcome: AnswerOutcome } | RequestFailure;

export const SUBMIT_TIMEOUT_MS = REQUEST_TIMEOUT_MS;

const OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed"];

function isAnswerOutcome(value: unknown): value is AnswerOutcome {
  return OUTCOMES.includes(value);
}

function parseOutcome(json: unknown): AnswerOutcome | null {
  const outcome = (json as { outcome?: unknown } | null)?.outcome;
  return isAnswerOutcome(outcome) ? outcome : null;
}

export async function submitAnswer(
  request: SubmitAnswerRequest,
  options: RequestOptions = {},
): Promise<SubmitResult> {
  const result = await postJson("/api/answer", request, parseOutcome, options);
  return result.ok ? { ok: true, outcome: result.value } : result;
}
