/**
 * Kontrol sayfasının bağlantı katmanı: üretim uç noktaları, üyenin GÖRDÜĞÜ
 * soruya bağlı hüküm işleyicisi ve odak geçişleri. KontrolClient hook içerir,
 * düz testte çağrılamaz; bu fabrika hook içermeyen tek parçadır ve istemci ile
 * testler AYNI örnekleri kullanır — istemci buradaki korumaların hiçbirini
 * atlayamaz (bkz. app/play/play-wiring.ts, aynı ayrım).
 */
import type { ReviewRequestResult } from "../../lib/submit-review";
import type { KontrolFlow, KontrolState } from "./kontrol-flow";
import type { Verdict } from "../../lib/review-queue";
import { INITIAL_KONTROL_STATE, createKontrolFlow, type KontrolActions } from "./kontrol-flow";

export type KontrolWiringDeps = {
  /** GET /api/review (üretimde lib/submit-review.ts `fetchReviewQuestion`). */
  fetchQueue: () => Promise<ReviewRequestResult>;
  /** POST /api/review (üretimde lib/submit-review.ts `submitReview`). */
  submit: KontrolActions["submit"];
  /** Sayfa hâlâ mount mu; kalktıysa geç gelen yanıt yok sayılır. */
  isMounted?: () => boolean;
  /** 401: /giris'e yönlendirme. */
  onUnauthorized: () => void;
  /** İsteğin uçuşu (aria-disabled); seçimli. */
  onBusyChange?: (busy: boolean) => void;
  /** React state güncellemesi; akışın elindeki state'in aynısı verilir. */
  setState: (state: KontrolState) => void;
};

export type FocusTargets = {
  /** Ekran başlığına odak ver (yeni soru ya da yeni aşama). */
  heading: () => void;
  /**
   * "Sıradaki soru" düğmesine odak ver: kaydedildi işareti hüküm düğmelerini
   * ekrandan kaldırır ve odaklanılan düğme de gider — odağı düğmesiz bırakma.
   */
  nextQuestionButton: () => void;
};

export type KontrolWiring = {
  /** Akışın elindeki state; istemci çizimini bunu okuyarak yapar. */
  readonly state: KontrolState;
  /** Kuyruğu getir: ilk yükleme, "Yeniden dene", "Sıradaki soru". */
  load: () => Promise<void>;
  /**
   * Ekran her çiziminde çağrılır; dönen işleyici üyenin GÖRDÜĞÜ soruya
   * bağlıdır. Eski bir çizimin olayı yeni soruya hükmedemez: kapandaki soru
   * kimliği akışın elindekiyle uyuşmazsa `judge` isteği hiç atılmaz.
   * `shownQuestionId` null (soru yokken) işleyici hiçbir şey yapmaz.
   */
  verdictHandler: (shownQuestionId: number | null) => (verdict: Verdict) => void;
  /**
   * React'in render etkisinden çağrılır: yeni soru ya da yeni aşamayla
   * BAŞLIĞA odak verir; aynı soru üzerindeki "kaydedildi" işareti ise o
   * an kaybolan hüküm düğmesinin yerine "Sıradaki soru" düğmesini odaklar.
   * Render etkisinde olmak zorunda — akış state'i yazdığında düğme ref'i
   * henüz yeni çizime takılmamıştır.
   */
  syncFocus: (next: KontrolState, targets: FocusTargets) => void;
};

/** Odak kararı, başlı başına: yükleme dışında AŞAMA ya da SORU değiştiyse başlık. */
function shouldFocusHeading(prev: KontrolState, next: KontrolState): boolean {
  if (next.phase === "loading") return false;
  return prev.phase !== next.phase || prev.question?.questionId !== next.question?.questionId;
}

/** Aynı soruda "kaydedildi" işareti: hüküm düğmesi gitti, sıradaki düğmesine odak. */
function shouldFocusNextQuestion(prev: KontrolState, next: KontrolState): boolean {
  return (
    prev.phase === "question" &&
    next.phase === "question" &&
    !prev.saved &&
    next.saved &&
    prev.question?.questionId === next.question?.questionId
  );
}

export function createKontrolWiring(deps: KontrolWiringDeps): KontrolWiring {
  const flow: KontrolFlow = createKontrolFlow({
    fetchQueue: deps.fetchQueue,
    submit: deps.submit,
    isMounted: () => (deps.isMounted?.() ?? true),
    onUnauthorized: deps.onUnauthorized,
    onBusyChange: deps.onBusyChange,
    setState: deps.setState,
  });

  let lastSeenState: KontrolState = INITIAL_KONTROL_STATE;

  return {
    get state() {
      return flow.state;
    },

    load: () => flow.load(),

    verdictHandler(shownQuestionId) {
      return (verdict) => {
        if (shownQuestionId === null) return;
        void flow.judge(shownQuestionId, verdict);
      };
    },

    syncFocus(next, targets) {
      if (shouldFocusHeading(lastSeenState, next)) {
        targets.heading();
      } else if (shouldFocusNextQuestion(lastSeenState, next)) {
        targets.nextQuestionButton();
      }
      lastSeenState = next;
    },
  };
}
