/**
 * Klavye açıkken halka tek satırlık şeride döner. Ölçü `visualViewport`:
 * Android Chrome ve iOS Safari klavye açılınca yalnız GÖRÜNEN alanı küçültür,
 * sayfanın yüksekliği (ve `max-height` medya sorguları) aynı kalır.
 */
export const COMPACT_MAX_HEIGHT = 520;

type ViewportSize = { height: number; scale: number };

/** Yakınlaştırma da `height`ı küçültür; `scale` ile çarpmak onu ayıklar. */
export function isCompactView(viewport: ViewportSize | null | undefined, windowHeight: number): boolean {
  const height = viewport ? viewport.height * viewport.scale : windowHeight;
  return height <= COMPACT_MAX_HEIGHT;
}

/** useSyncExternalStore için abone olma ve okuma. */
export function subscribeCompactView(onChange: () => void): () => void {
  const target: EventTarget = window.visualViewport ?? window;
  target.addEventListener("resize", onChange);
  return () => target.removeEventListener("resize", onChange);
}

export function readCompactView(): boolean {
  return isCompactView(window.visualViewport, window.innerHeight);
}
