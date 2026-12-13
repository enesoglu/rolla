import type { CSSProperties } from "react";
import Link from "next/link";

import { rateLimitedMessage } from "../../lib/resolve-answer";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { Wordmark } from "../wordmark";
import { emptyLoopCells, type LoopCell } from "./loop-layout";
import { EmptyPlate } from "./plate";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type LoadingSlotStyle = CSSProperties & {
  "--loop-row": number;
  "--loop-col": number;
};

function loadingSlotStyle(cell: LoopCell): LoadingSlotStyle {
  return {
    "--loop-row": cell.row,
    "--loop-col": cell.col,
  };
}

const LOADING_CELLS = emptyLoopCells(0);

/** Yükleme duyurusunun metni; hem canlı bölge hem yükleme ekranı aynıını söyler. */
export const LOADING_STATUS_TEXT = TEXTS.tr.start.loading;

/**
 * Oyun sayfasının TEK canlı bölgesi. Tüm aşamalarda mount kalır; yükleme
 * başlayınca metni "Harfler diziliyor" olur, bitince boşalır. Bölge metinle
 * birlikte mount olursa ekran okuyucular duyuruyu kaçırabilir — o yüzden
 * duyuru yükleme ekranının kendi metninde değil, sürekli duran burada.
 * Hook içermez.
 */
export function PlayLiveRegion({
  loading,
  locale = DEFAULT_LOCALE,
}: {
  loading: boolean;
  locale?: Locale;
}) {
  return (
    <div role="status" lang={TEXTS[locale].lang} className="sr-only">
      {loading ? TEXTS[locale].start.loading : ""}
    </div>
  );
}

/**
 * Oyun başlarken gösterilen yükleme ekranı. Boş plaka halkası oyun ekranındaki
 * son konumunda durur (üstteki sayaç ve skor satırının yeri korunur), böylece
 * sorular geldiğinde hiçbir öğe zıplamaz. Kısa ekranlarda oyunun tek satırlık
 * şerit düzenini alır (`data-compact`, bkz. game-screen ve compact-view.ts):
 * geçiş sırasında yer değiştirmesin. Plakalar buton değildir ve ekran
 * okuyucudan gizlidir; "Harfler diziliyor" duyurusunu PlayLiveRegion yapar,
 * buradaki metin yalnızca görür. Hook içermez.
 */
export function LoadingScreen({
  compact = false,
  locale = DEFAULT_LOCALE,
}: { compact?: boolean; locale?: Locale } = {}) {
  return (
    <main
      lang={TEXTS[locale].lang}
      data-compact={compact || undefined}
      className="game-screen flex min-h-dvh flex-col items-center gap-sm px-xs py-sm sm:gap-md sm:p-lg"
    >
      <div aria-hidden="true" className="loop-width min-h-11 w-full px-xs" />
      <div aria-hidden="true" className="h-5" />

      <div className="plate-loop">
        <div className="plate-loop-track" aria-hidden="true">
          {LOADING_CELLS.map((cell, index) =>
            EmptyPlate({
              plateKey: `loading-${index}`,
              className: "plate-loop-slot",
              style: loadingSlotStyle(cell),
            }),
          )}
        </div>
        <div className="plate-loop-clue">
          <p className="plate-loop-clue-text">{TEXTS[locale].start.loading}</p>
        </div>
      </div>
    </main>
  );
}

export type StartErrorScreenProps = {
  onRetry: () => void;
  busy?: boolean;
  /** Oyun başlatma 429 ile reddedildiyse sunucunun söylediği beklenecek saniye. */
  rateLimitSeconds?: number;
  locale?: Locale;
};

/**
 * Oyun başlatılamadığında gösterilen ekran ("Oyun başlamadı"). Sayfayı yeniden
 * yüklemeden yeni oyun istemek için `onRetry` tetikler. Hız limitine takıldıysa
 * genel metin yerine beklenecek süre söylenir. Hook içermez.
 */
export function StartErrorScreen({
  onRetry,
  busy = false,
  rateLimitSeconds,
  locale = DEFAULT_LOCALE,
}: StartErrorScreenProps) {
  const t = TEXTS[locale].start;
  function handleRetry() {
    if (busy) return;
    onRetry();
  }

  return (
    <main
      lang={TEXTS[locale].lang}
      className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg"
    >
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />

        <h2 className="text-3xl leading-tight sm:text-4xl">{t.errorTitle}</h2>

        <p className="text-base leading-relaxed text-foreground">
          {rateLimitSeconds !== undefined
            ? rateLimitedMessage(rateLimitSeconds, locale)
            : t.errorBody}
        </p>

        <div className="flex flex-wrap items-center gap-md pt-xs">
          <button
            type="button"
            onClick={handleRetry}
            aria-disabled={busy}
            className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            {t.retry}
          </button>
          <Link
            href="/"
            className={`inline-flex items-center px-sm font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
          >
            {t.home}
          </Link>
        </div>
      </div>
    </main>
  );
}
