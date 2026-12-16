/**
 * When the keyboard is open, the loop collapses to a single-row strip. Measured
 * via `visualViewport`: Android Chrome and iOS Safari only shrink the VISIBLE
 * viewport when the keyboard opens, leaving page height (and `max-height` media
 * queries) unchanged.
 */
export const COMPACT_MAX_HEIGHT = 520;

type ViewportSize = { height: number; scale: number };

/** Pinch-zoom also shrinks `height`; multiplying by `scale` filters it out. */
export function isCompactView(viewport: ViewportSize | null | undefined, windowHeight: number): boolean {
  const height = viewport ? viewport.height * viewport.scale : windowHeight;
  return height <= COMPACT_MAX_HEIGHT;
}

/** Subscribe and read helpers for useSyncExternalStore. */
export function subscribeCompactView(onChange: () => void): () => void {
  const target: EventTarget = window.visualViewport ?? window;
  target.addEventListener("resize", onChange);
  return () => target.removeEventListener("resize", onChange);
}

export function readCompactView(): boolean {
  return isCompactView(window.visualViewport, window.innerHeight);
}
