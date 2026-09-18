/**
 * Cevap/pas isteğinin istemci tarafı. Ağ, sunucu hatası, zaman aşımı ve bozuk
 * yanıtı TEK bir sonuç tipine indirger; hiçbir durumda fırlatmaz.
 *
 * Neden ayrı bir modül: eskiden `res.json()`'ın çıktısı doğrudan kullanılıyordu,
 * OK olmayan bir yanıt (401/404/500) `outcome`suz bir gövde döndürüyor ve pas
 * gibi işleniyordu — sunucu hiçbir şey kaydetmemişken harf ilerliyordu. Burada
 * yalnızca 2xx VE geçerli bir `outcome` "ok" sayılır.
 *
 * Zaman aşımı: istek takılırsa oyuncu (ve `single-flight` kilidi) süre bitene
 * kadar çakılı kalırdı. AbortController ile kesilir; `AbortSignal.timeout`
 * yerine bilerek AbortController + setTimeout — eski iOS'ta yok ve sahte
 * zamanlayıcıyla test edilemiyor. Yeniden denemek güvenli: sunucu aynı soruyu
 * iki kez sonuçlandırmaz, tekrar gelen istek saklanan sonucu döner
 * (lib/record-answer.ts).
 */

export type AnswerOutcome = "correct" | "wrong" | "passed";

export type SubmitAnswerRequest = {
  sessionId: number;
  questionId: number;
  answer: string;
};

export type SubmitFailureReason =
  /** OK olmayan HTTP yanıtı (401 / 404 / 500 ...). */
  | "http"
  /** İstek SUBMIT_TIMEOUT_MS içinde tamamlanmadı. */
  | "timeout"
  /** Bağlantı kurulamadı ya da koptu. */
  | "network"
  /** 2xx geldi ama gövde geçerli bir sonuç taşımıyor. */
  | "invalid";

export type SubmitResult =
  | { ok: true; outcome: AnswerOutcome }
  | { ok: false; reason: SubmitFailureReason; status?: number };

export const SUBMIT_TIMEOUT_MS = 10_000;

type SubmitOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

const OUTCOMES: readonly unknown[] = ["correct", "wrong", "passed"];

function isAnswerOutcome(value: unknown): value is AnswerOutcome {
  return OUTCOMES.includes(value);
}

export async function submitAnswer(
  request: SubmitAnswerRequest,
  { fetchImpl = fetch, timeoutMs = SUBMIT_TIMEOUT_MS }: SubmitOptions = {},
): Promise<SubmitResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl("/api/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: controller.signal,
    });

    if (!res.ok) return { ok: false, reason: "http", status: res.status };

    // Gövdeyi okumak da aynı zaman aşımının altında: başlıklar geldikten sonra
    // takılan bir gövde de oyuncuyu kilitlememeli.
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, reason: controller.signal.aborted ? "timeout" : "invalid" };
    }

    const outcome = (body as { outcome?: unknown } | null)?.outcome;
    if (!isAnswerOutcome(outcome)) return { ok: false, reason: "invalid" };

    return { ok: true, outcome };
  } catch {
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
