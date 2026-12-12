import type { CSSProperties } from "react";
import Link from "next/link";

import { rateLimitedMessage } from "../../lib/resolve-answer";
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
export const LOADING_STATUS_TEXT = "Harfler diziliyor";

/**
 * Oyun sayfasının TEK canlı bölgesi. Tüm aşamalarda mount kalır; yükleme
 * başlayınca metni "Harfler diziliyor" olur, bitince boşalır. Bölge metinle
 * birlikte mount olursa ekran okuyucular duyuruyu kaçırabilir — o yüzden
 * duyuru yükleme ekranının kendi metninde değil, sürekli duran burada.
 * Hook içermez.
 */
export function PlayLiveRegion({ loading }: { loading: boolean }) {
  return (
    <div role="status" className="sr-only">
      {loading ? LOADING_STATUS_TEXT : ""}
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
export function LoadingScreen({ compact = false }: { compact?: boolean } = {}) {
  return (
    <main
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
          <p className="plate-loop-clue-text">{LOADING_STATUS_TEXT}</p>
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
}: StartErrorScreenProps) {
  function handleRetry() {
    if (busy) return;
    onRetry();
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />

        <h2 className="text-3xl leading-tight sm:text-4xl">Oyun başlamadı</h2>

        <p className="text-base leading-relaxed text-foreground">
          {rateLimitSeconds !== undefined
            ? rateLimitedMessage(rateLimitSeconds)
            : "Bağlantını kontrol edip yeniden dene."}
        </p>

        <div className="flex flex-wrap items-center gap-md pt-xs">
          <button
            type="button"
            onClick={handleRetry}
            aria-disabled={busy}
            className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            Yeniden dene
          </button>
          <Link
            href="/"
            className={`inline-flex items-center px-sm font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
          >
            Ana sayfa
          </Link>
        </div>
      </div>
    </main>
  );
}
