/**
 * Focus containment helpers for modal dialogs and sheets.
 * Keeps Tab and Shift+Tab inside the open modal container and lets callers
 * inspect desktop vs phone breakpoint cleanly via matchMedia.
 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "textarea:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * Returns focusable elements inside `container` in DOM order, skipping
 * elements with `tabindex="-1"` or `aria-hidden="true"`. A named radio group
 * contributes one stop: its checked option, or the first option if none is checked.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.tabIndex < 0) return false;
    return true;
  });
  return candidates.filter((el) => {
    if (!isNamedRadio(el)) return true;
    const group = candidates.filter((option) => sameRadioGroup(el, option));
    return el === (group.find((option) => option.checked) ?? group[0]);
  });
}

function isNamedRadio(el: Element | null): el is HTMLInputElement {
  return el?.tagName === "INPUT" && (el as HTMLInputElement).type === "radio" &&
    Boolean((el as HTMLInputElement).name);
}

function sameRadioGroup(radio: HTMLInputElement, option: Element): option is HTMLInputElement {
  return isNamedRadio(option) && option.name === radio.name && option.form === radio.form;
}

type TabKeyEventLike = {
  key: string;
  shiftKey: boolean;
  preventDefault: () => void;
};

/**
 * Cycles Tab / Shift+Tab focus within `container`. Returns `true` when focus
 * was intercepted and moved; returns `false` for non-Tab keys or empty modals.
 */
export function trapFocusKeyDown(
  event: TabKeyEventLike,
  container: HTMLElement | null,
  activeElement: Element | null = typeof document !== "undefined" ? document.activeElement : null,
): boolean {
  if (event.key !== "Tab" || !container) return false;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return false;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const index = focusable.findIndex((el) =>
    el === activeElement ||
    (isNamedRadio(activeElement) && container.contains(activeElement) && sameRadioGroup(activeElement, el)),
  );

  if (index === -1) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }

  if (event.shiftKey && index === 0) {
    event.preventDefault();
    last.focus();
    return true;
  }

  if (!event.shiftKey && index === focusable.length - 1) {
    event.preventDefault();
    first.focus();
    return true;
  }

  return false;
}

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

/** Subscribe and read helpers for `useSyncExternalStore` (lg breakpoint: 1024 px). */
export function readDesktopLayout(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

export function subscribeDesktopLayout(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
  if (typeof mq.addEventListener === "function") {
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }
  return () => {};
}
