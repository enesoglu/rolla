import Link from "next/link";

import { DEFAULT_LOCALE, localePath, TEXTS, type Locale } from "../lib/texts";
import { TOUCH_TARGET_CLASS } from "./play/touch-target";
import { ThemeToggle } from "./theme-toggle";

export type AppHeaderProps = {
  locale?: Locale;
  /** Optional class override for page width alignment. */
  className?: string;
};

/**
 * Shared top bar across rolla screens:
 * rolla dot shape at left linking home, theme dot and `enesoglu` at right.
 * Aligns with the 64px desktop / 20px phone page margins on every screen.
 * Hook-free so screens remain expandable in unit tests.
 */
export function AppHeader({ locale = DEFAULT_LOCALE, className }: AppHeaderProps = {}) {
  return (
    <header
      className={`mx-auto flex w-full max-w-[1440px] items-center justify-between px-5 py-3.5 sm:px-8 lg:px-16 lg:py-9 ${className ?? ""}`}
    >
      <Link
        href={localePath("/", locale)}
        aria-label={TEXTS[locale].header.homeLabel}
        className={`inline-flex items-center justify-start ${TOUCH_TARGET_CLASS}`}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="20 0 60 100"
          aria-hidden="true"
          className="h-8 w-auto"
        >
          <path
            fill="var(--color-accent-text)"
            fillRule="evenodd"
            d="M20 30A30 30 0 1 1 60 58.28V68H40V40H50A10 10 0 1 0 40 30Z"
          />
          <path
            fill="var(--color-rolla-partner)"
            fillRule="evenodd"
            d="M37 87A13 13 0 0 1 63 87A13 13 0 0 1 37 87Z"
          />
        </svg>
      </Link>

      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <ThemeToggle locale={locale} />
        <a
          href="https://enesoglu.com"
          className={`inline-flex items-center justify-end text-[20px] font-extrabold tracking-[-0.03em] text-ink hover:opacity-80 ${TOUCH_TARGET_CLASS}`}
        >
          enesoglu
        </a>
      </div>
    </header>
  );
}
