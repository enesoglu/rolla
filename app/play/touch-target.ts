/**
 * Dokunma hedefi tabanı: en az 44×44 CSS px (WCAG 2.5.5, Apple HIG).
 *
 * Tailwind'in sayısal ölçeği: min-h-11 / min-w-11 = calc(var(--spacing) * 11)
 * = 11 × 0.25rem = 2.75rem = 44px (derlenmiş CSS'te doğrulandı). Sayısal ölçek
 * globals.css'teki xs/sm/md/lg/xl token'larıyla çakışmaz.
 */
export const TOUCH_TARGET_CLASS = "min-h-11 min-w-11";
