"use client";

import type { ReactNode } from "react";

/** Runs once, when the row appears: a stable callback ref, so the component needs no hooks. */
function showCurrentFilter(row: HTMLElement | null) {
  const current = row?.querySelector("[aria-current]");
  if (!row || !current) return;
  const hidden = current.getBoundingClientRect().right - row.getBoundingClientRect().right;
  if (hidden > 0) row.scrollLeft += hidden + 20;
}

/**
 * The filter links of a list: one line that scrolls sideways on phones, up to
 * the edge of the screen. The current filter may lie beyond that edge, so it is
 * scrolled into view when the page opens. The vertical padding leaves room for
 * the focus outline, which a scrolling box would cut.
 */
export function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav
      ref={showCurrentFilter}
      aria-label={label}
      className="-mx-5 -my-1.5 flex items-center gap-x-[26px] overflow-x-auto px-5 py-1.5 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:mx-0 lg:gap-x-7 lg:overflow-visible lg:px-0"
    >
      {children}
    </nav>
  );
}
