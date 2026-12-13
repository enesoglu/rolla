/**
 * Kontrol ekranının akışı: kuyruğu yükle, hüküm al, sıradakini yükle.
 *
 * KontrolClient hook kullandığı için düz testte çalıştırılamıyor; akışın kendisi
 * burada, state ve yan etkiler `actions` ile dışarıdan veriliyor (bkz.
 * lib/finish-flow.ts ve app/play/game-start.ts — aynı stil). İstemcinin
 * bağlantı katmanı (üretim uç noktaları, hüküm işleyicisinin GÖRÜLEN soruya
 * bağlanması, başlık odağı) kontrol-wiring.ts'tedir.
 *
 * Kurallar:
 *  - TEK uçan istek kilidi taşır (çift dokunuşta ikinci istek hiç başlamaz) ve
 *    hüküm ile sıradaki soru AYNI kilitte yürür: hüküm uçarken yeni soru
 *    istenmez, hüküm bitmeden öncekine dönülmez.
 *  - Hüküm, üyenin GÖRDÜĞÜ soruya bağlıdır: `judge` çağrısının soru kimliği
 *    akışın elindekiyle uyuşmazsa istek hiç atılmaz. Ekran ilerleyip kilidi
 *    bıraktıktan sonra eski bir çizimin olayı (React'in eski prop'larından
 *    gelebilir) yeni soruya hükmetmiş olurdu — oyun akışı aynı durumu halka
 *    bağlanarak çözer (bkz. app/play/play-wiring.ts `answerHandler`).
 *  - Başarısız hüküm soruyu ekranda bırakır ve kısa bir metin gösterir; üye
 *    aynı soruya yeniden hükmedebilir (aynı hüküm sunucuda hiçbir şeyi
 *    değiştirmez). 403 ve 404 başarısızlık DEĞİLDİR: sunucu hükmü reddetti
 *    (soru çekildi, üye geri alındı) — kuyruk yenilenir, sıradaki soru gelir.
 *  - Hüküm kaydedilip sıradaki soru GELMEZSE (ağ koptu) soru ekranda kalır,
 *    "kaydedildi" işareti taşır ve tek yaptığı iş GET olan bir düğme kalır:
 *    hükümü tekrar göndermek kandırmaca olurdu, sunucuda duruyor.
 *  - 401'de akış susar ve `onUnauthorized`'ı çağırır; katkıların geri
 *    alındığını hem GET'in 403'ü hem POST'un 403'ü söyler — POST'unki
 *    gövdeden okunur ve doğrudan "revoked" aşamasına geçer (izleyen GET
 *    429 alsa bile gerekçe eldededir).
 */
import { rateLimitedMessage } from "../../lib/resolve-answer";
import type { Verdict } from "../../lib/review-queue";
import { createSingleFlight } from "../../lib/single-flight";
import {
  REVOKED_MEMBER_MESSAGE,
  type ReviewEndpointFailure,
  type ReviewQuestionPayload,
  type ReviewRequestResult,
  type SubmitReviewRequest,
} from "../../lib/submit-review";
import type { RequestFailure } from "../../lib/post-json";

export type KontrolPhase = "loading" | "question" | "empty" | "error" | "revoked";

export type KontrolState = {
  phase: KontrolPhase;
  /** phase "question" iken dolu, başka türlü null. */
  question: ReviewQuestionPayload | null;
  judgedToday: number;
  /**
   * Hüküm kaydedildi ama sıradaki soru gelmedi: soru ekranda "kaydedildi"
   * işaretiyle durur, tek eylem GET olan "Sıradaki soru" düğmesidir.
   */
  saved: boolean;
  /** Son hüküm isteği başarısızsa kısa mesaj; soru ekranda kalır. */
  failure: string | null;
};

export const INITIAL_KONTROL_STATE: KontrolState = {
  phase: "loading",
  question: null,
  judgedToday: 0,
  saved: false,
  failure: null,
};

/** Hüküm isteği başarısız: 429'da sunucunun süresi, yoksa sade metin. */
export function verdictFailureMessage(failure: RequestFailure): string {
  return failure.retryAfterSeconds !== undefined
    ? rateLimitedMessage(failure.retryAfterSeconds)
    : "Hüküm kaydedilemedi; yeniden dene.";
}

export type KontrolActions = {
  /** GET /api/review. */
  fetchQueue: () => Promise<ReviewRequestResult>;
  /**
   * POST /api/review. Failure'ı 403 gerekçesiyle taşır (bkz.
   * lib/submit-review.ts `ReviewEndpointFailure`).
   */
  submit: (request: SubmitReviewRequest) => Promise<
    ({ ok: false } & ReviewEndpointFailure) | { ok: true }
  >;
  /** Sayfa hâlâ ekranda mı; kalktıysa state'e hiç dokunulmaz. */
  isMounted: () => boolean;
  /** Oturum ölmüşse (401): /giris'e yönlendir. */
  onUnauthorized: () => void;
  /** İsteğin uçuşu (butonların aria-disabled'ı); seçimli. */
  onBusyChange?: (busy: boolean) => void;
  /** Tek state güncellemesi; akışın elindeki state'in aynısı verilir. */
  setState: (state: KontrolState) => void;
};

export type KontrolFlow = {
  /** Akışın elindeki state; istemci çizimini bunu okuyarak yapar. */
  readonly state: KontrolState;
  readonly busy: boolean;
  /** İlk yükleme, "Yeniden dene" ve "Sıradaki soru": kuyruğu getir. */
  load: () => Promise<void>;
  /**
   * Bir hüküm gönderir. `shownQuestionId` üyenin ekranda GÖRDÜĞÜ sorudur;
   * akışın elindeki soru başka ise istek hiç atılmaz. Başarılıysa sıradaki
   * soru kendiliğinden gelir; 403/404'te kuyruk yenilenir.
   */
  judge: (shownQuestionId: number, verdict: Verdict) => Promise<void>;
};

export function createKontrolFlow(actions: KontrolActions): KontrolFlow {
  let state = INITIAL_KONTROL_STATE;
  const flight = createSingleFlight(actions.onBusyChange);

  function commit(next: KontrolState): void {
    state = next;
    actions.setState(next);
  }

  /**
   * Kuyruk yanıtını state'e yazar. Kilitsiz: çağıran kilidi taşır.
   * `verdictJustSaved`: bu getirme, KAYDEDİLMİŞ bir hükmün ardından geliyor;
   * GET başarısız olursa soru "kaydedildi" işaretiyle ekranda kalır, kayıp
   * sayılmaz. Yenilenme (403/404 sonrası) veya ilk yüklemede ise hata ekranı
   * dürüsttür.
   */
  async function applyQueue(verdictJustSaved: boolean): Promise<void> {
    const result = await actions.fetchQueue();
    if (!actions.isMounted()) return;

    if (!result.ok) {
      if (result.unauthorized) {
        actions.onUnauthorized();
        return;
      }
      // GET'in 403'ü tek anlama gelir: katkılar geri alınmış. Ekranın vereceği
      // metin kontrol-wiring/screen katmanındadır; akış fazı söyler.
      if (result.status === 403) {
        commit({ ...state, phase: "revoked", question: null, saved: false, failure: null });
        return;
      }
      if ((verdictJustSaved || state.saved) && state.question) {
        // Hüküm sunucuda; yalnız sıradaki soru gelmedi. Soru ekranda kalır.
        commit({ ...state, phase: "question", saved: true, failure: null });
        return;
      }
      commit({ ...state, phase: "error", question: null, saved: false, failure: null });
      return;
    }

    const { question, judgedToday } = result.value;
    commit({
      phase: question ? "question" : "empty",
      question,
      judgedToday,
      saved: false,
      failure: null,
    });
  }

  return {
    get state() {
      return state;
    },

    get busy() {
      return flight.busy;
    },

    load() {
      return flight.run(() => applyQueue(false));
    },

    judge(shownQuestionId, verdict) {
      return flight.run(async () => {
        // Üyenin gördüğü soru bu mudur? Değilse (akış çoktan ilerledi, olay
        // eski bir çizimden geldi) ya da soru hükmedilmiş olarak "kaydedildi"
        // işaretiyle duruyorsa istek hiç atılmaz.
        const question = state.question;
        if (
          state.phase !== "question" ||
          state.saved ||
          !question ||
          question.questionId !== shownQuestionId
        ) {
          return;
        }

        const result = await actions.submit({ questionId: question.questionId, verdict });
        if (!actions.isMounted()) return;

        if (!result.ok) {
          if (result.status === 401) {
            actions.onUnauthorized();
            return;
          }
          // Katkıların geri alındığı red gerekçesini POST'UN KENDİSİ söyler:
          // hız limiti paylaşımlı olduğundan izleyen GET 429 alabilir — o
          // zaman da üye generic yükleme hatası görürdü. Gerekçe gövdeden
          // geldi (lib/submit-review.ts), GET'e gerek kalmadan gösterilir.
          if (result.status === 403 && result.serverReason === REVOKED_MEMBER_MESSAGE) {
            commit({ ...state, phase: "revoked", question: null, saved: false, failure: null });
            return;
          }
          // Diğer 403'ler (bayat soru) ve 404: yeniden denemek boşuna,
          // kuyruğu yenile, sıradaki gelsin.
          if (result.status === 403 || result.status === 404) {
            await applyQueue(false);
            return;
          }
          // Ağ/zaman aşımı/429: soru ekranda kalır, üye yeniden hükmedebilir.
          commit({ ...state, failure: verdictFailureMessage(result) });
          return;
        }

        await applyQueue(true);
      });
    },
  };
}
