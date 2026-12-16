import Link from "next/link";

import { TOUCH_TARGET_CLASS } from "../play/touch-target";

export type ModerationNavItem = "reports" | "members" | "site";

export type ModerationNavProps = {
  /** Which moderation page is currently open, if either. */
  active?: ModerationNavItem;
  /** Only admins see the "Üyeler" and "Site modu" links. */
  isAdmin: boolean;
};

/**
 * Top navigation of every moderation page ("Şikâyetler", admin-only "Üyeler"
 * and "Site modu", "Oyuna dön"). Hook-free so it can be called as a plain function in element
 * tree tests without a DOM.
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
    {
      key: "play",
      label: "Oyuna dön",
      href: "/play",
      isCurrent: false,
    },
  ];

  return (
    <nav
      aria-label="Moderasyon menüsü"
      className="flex w-full flex-wrap items-center gap-x-lg gap-y-xs border-b border-border"
    >
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.isCurrent ? "page" : undefined}
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center border-b-4 font-bold ${
            item.isCurrent
              ? "border-accent text-foreground"
              : "border-transparent text-accent hover:underline"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
