/**
 * İnceleme uç noktasının istemci tarafı: GET (sıradaki soru) ve POST (hüküm).
 *
 * Hata disiplini oyunun istekleriyle AYNI (bkz. lib/post-json.ts): OK olmayan
 * yanıt, ağ hatası, 10 sn zaman aşımı ve bozuk gövde tek sonuca iner, hiçbir
 * durumda fırlatılmaz; zaman aşımı için bilerek AbortController +
 * setTimeout, AbortSignal.timeout yerine (eski iOS'ta yok).
 *
 * postJson BURADAN DEĞİL kendi yolumuzdan yürür: postJson OK-dışı gövdeleri
 * bilerek atar, oysa 403'ün GÖVDESİ gerekir — sunucu red gerekçesini
 * ("Katkıların geri alındığı için soru kontrolüne katılamazsın." gibi)
 * gövdede taşır ve akış, hız limiti GET'i gölgelese bile gerekçeyi POST'un
 * kendisinden göstermek zorundadır. İstek disiplini (zaman aşımı, Retry-After
 * sözleşmesi, fırlatmama) bu dosyada TEK yerde durur: GET de POST da aynı
 * yoldan geçer.
 *
 * 401 ayrı işaretlenir ki istemci hata metni yerine `/giris`e yönlensin.
 */
import { REQUEST_TIMEOUT_MS, type RequestFailure, type RequestOptions } from "./post-json";
import type { Verdict } from "./review-queue";

export type { Verdict };

export type ReviewQuestionPayload = {
  questionId: number;
  letter: string;
  clue: string;
  answer: string | null;
};

/** GET /api/review yanıtı: sıradaki soru ya da "kuyruk boş" + bugünkü sayı. */
export type ReviewQueuePayload = {
  question: ReviewQuestionPayload | null;
  judgedToday: number;
};

export type SubmitReviewRequest = {
  questionId: number;
  verdict: Verdict;
};

/**
 * Katkısı geri alınmış üyeye söylenen cümle — karar metni. Uç nokta 403
 * gövdesinde de kontrol ekranında da AYNI cümle döner: hem istemci hem sunucu
 * bu modülden okur, iki metin ayrı ayrı yazılırsa kayar.
 */
export const REVOKED_MEMBER_MESSAGE =
  "Katkıların geri alındığı için soru kontrolüne katılamazsın.";

/** Oyunun istek sonuçlarıyla aynı biçim + 403'ün gerekçesi. */
export type ReviewEndpointFailure = RequestFailure & {
  /** 403 gövdesindeki Türkçe gerekçe cümlesi; başka durumlarda yoktur. */
  serverReason?: string;
};

function parseReviewQueue(json: unknown): ReviewQueuePayload | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const { question, judgedToday } = json as Record<string, unknown>;
  if (typeof judgedToday !== "number" || !Number.isInteger(judgedToday) || judgedToday < 0) {
    return null;
  }
  if (question === null) return { question: null, judgedToday };

  if (typeof question !== "object" || Array.isArray(question)) return null;
  const q = question as Record<string, unknown>;
  if (typeof q.questionId !== "number" || !Number.isInteger(q.questionId)) return null;
  if (typeof q.letter !== "string" || typeof q.clue !== "string") return null;
  if (q.answer !== null && typeof q.answer !== "string") return null;

  return {
    question: {
      questionId: q.questionId,
      letter: q.letter,
      clue: q.clue,
      answer: q.answer,
    },
    judgedToday,
  };
}

/** 429 ile gelen `Retry-After`: postJson'la aynı sözleşme (tam saniye, 1..3600). */
function retryAfterOf(res: Response): number | undefined {
  const header = res.status === 429 ? (res.headers.get("Retry-After") ?? "") : "";
  const seconds = /^\d{1,4}$/.test(header) ? Number(header) : 0;
  return seconds >= 1 && seconds <= 3_600 ? seconds : undefined;
}

/** 403 gövdesindeki gerekçe cümlesi; okunamıyorsa sessiz kalır — red zaten belli. */
async function serverReasonOf(res: Response): Promise<string | undefined> {
  if (res.status !== 403) return undefined;
  try {
    const json = (await res.json()) as { error?: unknown };
    return typeof json?.error === "string" ? json.error : undefined;
  } catch {
    return undefined;
  }
}

type EndpointOutcome =
  | { ok: true; json: unknown }
  | ({ ok: false; unauthorized: boolean } & ReviewEndpointFailure);

/** GET ve POST'un ortak yolu: zaman aşımı, Retry-After, 403 gerekçesi, parse. */
async function callReviewEndpoint(
  method: "GET" | "POST",
  body: unknown,
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<EndpointOutcome> {
  const { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl("/api/review", {
      method,
      ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    if (!res.ok) {
      const retryAfterSeconds = retryAfterOf(res);
      const serverReason = await serverReasonOf(res);
      return {
        ok: false,
        unauthorized: res.status === 401,
        reason: "http",
        status: res.status,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        ...(serverReason !== undefined ? { serverReason } : {}),
      };
    }

    // Gövdeyi okumak da aynı zaman aşımının altında: başlıklar geldikten
    // sonra takılan bir gövde üyeyi kilitlememeli.
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return {
        ok: false,
        unauthorized: false,
        reason: controller.signal.aborted ? "timeout" : "invalid",
      };
    }

    return { ok: true, json };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      reason: controller.signal.aborted ? "timeout" : "network",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** GET /api/review sonucu — akışın `fetchQueue` sözleşmesi (bkz. kontrol-flow.ts). */
export type ReviewRequestResult =
  | { ok: true; value: ReviewQueuePayload }
  | ({ ok: false; unauthorized: boolean } & ReviewEndpointFailure);

export async function fetchReviewQuestion(
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<ReviewRequestResult> {
  const result = await callReviewEndpoint("GET", undefined, options);

  if (!result.ok) return result;
  const value = parseReviewQueue(result.json);
  if (value === null) return { ok: false, unauthorized: false, reason: "invalid" };
  return { ok: true, value };
}

export async function submitReview(
  request: SubmitReviewRequest,
  options: Omit<RequestOptions, "fetchImpl"> & { fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true } | ({ ok: false } & ReviewEndpointFailure)> {
  const result = await callReviewEndpoint("POST", request, options);

  if (!result.ok) {
    // unauthorized POST'te ayrı işlenmez (401 akışı GET gibi /giris'e gider);
    // failure alanları aynen taşınır, 403 gerekçesi dâhil.
    return {
      ok: false,
      reason: result.reason,
      ...(result.status !== undefined ? { status: result.status } : {}),
      ...(result.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: result.retryAfterSeconds }
        : {}),
      ...(result.serverReason !== undefined ? { serverReason: result.serverReason } : {}),
    };
  }

  // Yalnızca 2xx VE gövdesi { ok: true } olan yanıt başarıdır.
  return (result.json as { ok?: unknown } | null)?.ok === true
    ? { ok: true }
    : { ok: false, reason: "invalid" };
}
