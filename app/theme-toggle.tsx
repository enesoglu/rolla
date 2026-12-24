"use client";

import type { MouseEvent } from "react";

import { nextTheme, THEME_STORAGE_KEY, type Theme } from "../lib/theme";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../lib/texts";
import { TOUCH_TARGET_CLASS } from "./play/touch-target";

type ViewTransitionLike = {
  ready: Promise<void>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

function currentDocumentTheme(): Theme {
  const value = document.documentElement.dataset.theme;
  if (value === "dark" || value === "light") return value;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(next: Theme): void {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Private browsing or blocked storage: still switch for this session.
  }
}

function toggleThemeFromButton(event: MouseEvent<HTMLButtonElement>): void {
  if (typeof document === "undefined") return;
  const next = nextTheme(currentDocumentTheme());
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as DocumentWithViewTransition;

  if (reducedMotion || typeof doc.startViewTransition !== "function") {
    applyTheme(next);
    return;
  }

  const rect = event.currentTarget.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  const transition = doc.startViewTransition(() => {
    applyTheme(next);
  });

  void transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
        },
        {
          duration: 520,
          easing: "cubic-bezier(0.6, 0, 0.2, 1)",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => {
      // Fallback: theme is already applied.
    });
}

export type ThemeToggleProps = {
  locale?: Locale;
};

/**
 * Plain dot theme switch. Hook-free so composed screens can still
 * be expanded directly in unit tests without jsdom.
 */
export function ThemeToggle({ locale = DEFAULT_LOCALE }: ThemeToggleProps = {}) {
  return (
    <button
      type="button"
      onClick={toggleThemeFromButton}
      aria-label={TEXTS[locale].header.toggleTheme}
      className={`inline-flex cursor-pointer items-center justify-center rounded-full text-ink transition-transform duration-120 active:scale-[0.97] ${TOUCH_TARGET_CLASS}`}
    >
      <span aria-hidden="true" className="block h-[18px] w-[18px] rounded-full bg-ink" />
    </button>
  );
}
