/**
 * Oyunu bitirme akışı: tek uçan istek, başarısızlıkta "bitiriliyor" durumundan
 * ÇIKMA ve elle tekrar deneme. PlayClient hook kullandığı için düz testte
 * çalıştırılamıyor; akışın kendisi burada, state ve yan etkiler `actions` ve
 * `onStateChange` ile dışarıdan veriliyor.
 *
 * Eskiden `finishGame` `finishingRef`i bir kez true yapıp bırakıyordu: istek
 * başarısız olursa (ya da hiç dönmezse) oyun "bitiriliyor"da sonsuza dek asılı
 * kalıyor, sonuç ekranı gelmiyor, tekrar deneme yok, sunucuda `game_sessions.
 * ended_at` boş kalıyordu — beş dakikalık oyunun tamamı kayıptı.
 *
 * Şimdi:
 *  - Başarısızlıkta (OK olmayan yanıt, ağ hatası, 10 sn zaman aşımı, bozuk gövde)
 *    kilit açılır ve `failed` olur; arayüz mesaj + "Tekrar dene" gösterir.
 *  - "manual" tetikleyici (buton, "bitir" yazmak, son harf) her zaman yeniden dener.
 *  - "auto" tetikleyici (süre dolunca her saniye çalışan sayaç) başarısız bir
 *    denemeden sonra SUSAR: yoksa sunucu zaten zorlanırken saniyede bir istek
 *    yağdırılır. Oyuncu elle tekrar dener.
 *  - Bir kez başarıyla bitince bir daha istek atılmaz (sunucu ended_at'i her
 *    bitirmede yeniden yazıyor).
 */
import { createSingleFlight } from "./single-flight";
import { TEXTS } from "./texts";
import type { FinishResult, SubmitFinishResult } from "./submit-finish";

export const FINISH_REQUEST_FAILED_MESSAGE = TEXTS.tr.game.finishFailed;

/** "auto": süre dolması gibi otomatik tetikleyici. "manual": oyuncunun kendi eylemi. */
export type FinishTrigger = "auto" | "manual";

export type FinishState = {
  /** Bir bitirme isteği uçuyor. */
  busy: boolean;
  /** SON tamamlanan deneme başarısız oldu (tekrar deneme sürerken de true kalır). */
  failed: boolean;
  /** SON başarısız deneme 429 ile reddedildiyse beklenecek saniye; değilse null. */
  retryAfterSeconds: number | null;
};

export type FinishActions = {
  submit: (sessionId: number) => Promise<SubmitFinishResult>;
  onFinished: (result: FinishResult) => void;
};

export type FinishFlow = {
  readonly state: FinishState;
  run(trigger: FinishTrigger, sessionId: number | null, actions: FinishActions): Promise<void>;
};

export function createFinishFlow(onStateChange?: (state: FinishState) => void): FinishFlow {
  let failed = false;
  let failedRetryAfter: number | null = null;
  let finished = false;

  const flight = createSingleFlight(() =>
    onStateChange?.({ busy: flight.busy, failed, retryAfterSeconds: failedRetryAfter }),
  );

  return {
    get state() {
      return { busy: flight.busy, failed, retryAfterSeconds: failedRetryAfter };
    },

    async run(trigger, sessionId, actions) {
      if (!sessionId || finished) return;
      if (trigger === "auto" && failed) return;

      await flight.run(async () => {
        try {
          const result = await actions.submit(sessionId);
          if (result.ok) {
            failed = false;
            failedRetryAfter = null;
            finished = true;
            actions.onFinished(result.result);
          } else {
            failed = true;
            failedRetryAfter = result.retryAfterSeconds ?? null;
          }
        } catch {
          // `submit` fırlatmamalı; yine de beklenmedik bir hata oyuncuyu
          // "bitiriliyor"da bırakmasın — başarısızlık sayılır, tekrar denenir.
          failed = true;
          failedRetryAfter = null;
        }
      });
    },
  };
}
