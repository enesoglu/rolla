import type { Ref } from "react";
import Link from "next/link";

import type { Verdict } from "../../lib/review-queue";
import { REVOKED_MEMBER_MESSAGE, type ReviewQuestionPayload } from "../../lib/submit-review";
import type { KontrolPhase } from "./kontrol-flow";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";

/**
 * Cevabın küçük kobalt plakaları. Plakalar yalnız görünür: ekran okuyucu harf
 * harf okumaz, cevabı tek sözcük olarak `Cevap: …` paragrafından duyar. Uzun
 * cevaplar satır sonunda kırılır (flex-wrap); boşluk kendi genişliğinde bir
 * boşluk plakası çizer.
 */
function AnswerPlates({ answer }: { answer: string }) {
  return (
    <div aria-hidden="true" className="flex flex-wrap gap-xs">
      {[...answer].map((char, index) =>
        char === " " ? (
          <span key={index} className="w-3 shrink-0" />
        ) : (
          <span key={index} className="plate plate--current h-9 w-9">
            <span className="plate-letter relative z-10">{char.toLocaleUpperCase("tr-TR")}</span>
          </span>
        ),
      )}
    </div>
  );
}

const VERDICT_BUTTONS: ReadonlyArray<{
  verdict: Verdict;
  label: string;
  className: string;
}> = [
  {
    verdict: "sound",
    label: "Doğru",
    className: "bg-cobalt text-enamel",
  },
  {
    verdict: "broken",
    label: "Hatalı",
    className: "bg-red text-enamel",
  },
  {
    verdict: "unsure",
    label: "Emin değilim",
    className: "bg-surface text-foreground",
  },
];

function headingClasses(extra: string): string {
  return `font-display text-3xl font-bold leading-tight sm:text-4xl ${extra}`;
}

export type KontrolScreenProps = {
  phase: KontrolPhase;
  question?: ReviewQuestionPayload;
  judgedToday: number;
  /**
   * Hüküm kaydedildi ama sıradaki soru gelmedi: soru ekranda "kaydedildi"
   * işaretiyle durur; tek eylem GET olan "Sıradaki soru" düğmesidir.
   */
  saved?: boolean;
  /** Hüküm/GET isteği uçarken butonlar aria-disabled olur (gerçek disabled değil). */
  busy?: boolean;
  /** Son hüküm isteği başarısızsa kısa mesaj; soru ekranda kalır. */
  failure?: string | null;
  /** Yeni soru gelince/boşalınca odak başlığa döner. */
  headingRef?: Ref<HTMLHeadingElement>;
  /**
   * "Sıradaki soru" düğmesi: kaydedildi işareti hüküm düğmelerini kaldırınca
   * o an odaklanılan düğme gider — odak bu düğmeye geçer.
   */
  nextButtonRef?: Ref<HTMLButtonElement>;
  onVerdict?: (verdict: Verdict) => void;
  /** "Sıradaki soru": yalnız kuyruğu getirir, hüküm göndermez. */
  onNext?: () => void;
  onRetry?: () => void;
};

/** "Bugün N soruya baktın" — istisnasız her soruda görünür. */
function judgedTodayLine(judgedToday: number): string {
  return `Bugün ${judgedToday} soruya baktın`;
}

function handle(buttonAction: (() => void) | undefined, busy: boolean): () => void {
  return () => {
    if (busy || !buttonAction) return;
    buttonAction();
  };
}

/**
 * "Sözlük kontrolü" ekranı (Figma: Phone / Review). Hook içermez; düz
 * fonksiyon olarak çağrılıp element ağacı testte doğrudan incelenebilir.
 * Sayaç yok, puan yok: üye yalnız tanım–cevap uyumuna bakar.
 */
export function KontrolScreen({
  phase,
  question,
  judgedToday,
  saved = false,
  busy = false,
  failure,
  headingRef,
  nextButtonRef,
  onVerdict,
  onNext,
  onRetry,
}: KontrolScreenProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      {phase === "error" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Sorular gelmedi
          </h1>
          <p className="text-base leading-relaxed text-foreground">
            Bağlantını kontrol edip yeniden dene.
          </p>
          <button
            type="button"
            onClick={handle(onRetry, busy)}
            aria-disabled={busy}
            className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 sm:w-auto ${TOUCH_TARGET_CLASS}`}
          >
            Yeniden dene
          </button>
        </div>
      ) : phase === "revoked" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          {/* Uç noktanın 403 gövdesiyle aynı cümle: karar metni tek yerde durur. */}
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            {REVOKED_MEMBER_MESSAGE}
          </h1>
          {/* Çıkmaz sokak olmasın: oyun açık kalır. */}
          <Link
            href="/"
            className={`inline-flex items-center font-semibold text-accent underline underline-offset-4 ${TOUCH_TARGET_CLASS}`}
          >
            Ana sayfa
          </Link>
        </div>
      ) : phase === "empty" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Şimdilik bakacak soru kalmadı
          </h1>
          <p className="text-base leading-relaxed text-foreground">
            Bir oyun daha bitirince yenileri gelir.
          </p>
          <div className="flex flex-wrap items-center gap-md pt-xs">
            <Link
              href="/play"
              className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
            >
              Oyna
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Bu tanım doğru mu?
          </h1>

          {phase === "loading" ? (
            <p className="text-base leading-relaxed text-muted">Sorular yükleniyor</p>
          ) : question ? (
            <>
              <p className="text-sm text-muted">{judgedTodayLine(judgedToday)}</p>

              {/* Plakalar dekor: ekran okuyucu cevabı aşağıdaki tek sözcükten duyar. */}
              {question.answer ? (
                <>
                  {AnswerPlates({ answer: question.answer })}
                  <p className="sr-only">Cevap: {question.answer}</p>
                </>
              ) : null}

              <p className="text-base leading-relaxed text-foreground">{question.clue}</p>

              {saved ? (
                <>
                  {/*
                    Hüküm sunucuda; sıradaki soru gelmedi. Tek eylem GET: hükmü
                    yeniden göndermek kandırmaca olurdu — sunucuda duruyor.
                  */}
                  <p role="status" className="text-sm text-muted">
                    Hüküm kaydedildi.
                  </p>
                  <div className="flex w-full flex-col gap-sm pt-xs">
                    <button
                      type="button"
                      ref={nextButtonRef}
                      onClick={handle(onNext, busy)}
                      aria-disabled={busy}
                      className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
                    >
                      Sıradaki soru
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {failure ? (
                    <p role="alert" className="text-sm text-danger">
                      {failure}
                    </p>
                  ) : null}

                  <div className="flex w-full flex-col gap-sm pt-xs">
                    {VERDICT_BUTTONS.map(({ verdict, label, className }) => (
                      <button
                        key={verdict}
                        type="button"
                        onClick={handle(onVerdict ? () => onVerdict(verdict) : undefined, busy)}
                        // aria-disabled, native disabled değil: fare olayını
                        // yutmaz — ikinci dokunuşu kilide
                        // bırakır.
                        aria-disabled={busy}
                        className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border px-lg py-sm font-semibold aria-disabled:opacity-40 ${className} ${TOUCH_TARGET_CLASS}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : null}
        </div>
      )}
    </main>
  );
}
