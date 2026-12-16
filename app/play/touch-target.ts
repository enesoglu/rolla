/**
 * Touch target floor: at least 44×44 CSS px (WCAG 2.5.5, Apple HIG).
 *
 * Tailwind numeric scale: min-h-11 / min-w-11 = calc(var(--spacing) * 11)
 * = 11 × 0.25rem = 2.75rem = 44px (verified in compiled CSS). The numeric
 * scale does not collide with the xs/sm/md/lg/xl tokens in globals.css.
 */
export const TOUCH_TARGET_CLASS = "min-h-11 min-w-11";
