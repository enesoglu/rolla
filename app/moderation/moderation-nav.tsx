import Link from "next/link";

import { TEXTS } from "../../lib/texts";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { ThemeToggle } from "../theme-toggle";

export type ModerationNavItem = "reports" | "members" | "site";

export type ModerationNavProps = {
  /** Which moderation page is currently open, if any. */
  active?: ModerationNavItem;
  /** Only admins see the "Üyeler" and "Site modu" links. */
  isAdmin: boolean;
};

/**
 * Section navigation inside the moderation top bar ("Şikâyetler", admin-only
 * "Üyeler" and "Site modu"). Hook-free so it can be called as a
 * plain function in element tree tests without a DOM.
 */
export function ModerationNav({ active, isAdmin }: ModerationNavProps) {
  const items: {
    key: string;
    label: string;
    href: string;
    isCurrent: boolean;
  }[] = [
    {
      key: "reports",
      label: "Şikâyetler",
      href: "/moderation",
      isCurrent: active === "reports",
    },
    ...(isAdmin
      ? [
          {
            key: "members",
            label: "Üyeler",
            href: "/moderation/members",
            isCurrent: active === "members",
          },
          {
            key: "site",
            label: "Site modu",
            href: "/moderation/site",
            isCurrent: active === "site",
          },
        ]
      : []),
  ];

  return (
    <nav
      aria-label="Moderasyon menüsü"
      className="flex flex-wrap items-center gap-x-6 gap-y-1 lg:gap-x-8"
    >
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.isCurrent ? "page" : undefined}
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[16px] transition-colors lg:text-[17px] ${
            item.isCurrent
              ? "font-bold text-ink"
              : "font-medium text-quiet hover:text-ink"
          }`}
        >
          {item.isCurrent ? (
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent-text"
            />
          ) : null}
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * Shared moderation top bar:
 * rolla dot at left, section links beside it on desktop (below it on phones),
 * theme dot and `enesoglu` at right. A page that is none of the sections has its
 * own way back, so phones do not show the links there. Hook-free.
 */
export function ModerationHeader({ active, isAdmin }: ModerationNavProps) {
  return (
    <header className={`mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-[15px] px-5 pt-3.5 sm:px-8 lg:flex-nowrap lg:px-16 lg:py-9 ${active ? "" : "pb-2"}`}>
      <Link
        href="/"
        aria-label={TEXTS.tr.header.homeLabel}
        className={`inline-flex shrink-0 items-center justify-start ${TOUCH_TARGET_CLASS}`}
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

      <div className={`order-3 w-full lg:order-2 lg:ml-2 lg:block lg:w-auto lg:flex-1 ${active ? "" : "hidden"}`}>
        {ModerationNav({ active, isAdmin })}
      </div>

      <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-2.5 lg:order-3">
        <ThemeToggle locale="tr" />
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
