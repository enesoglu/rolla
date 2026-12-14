/**
 * The site modes as plain values, safe to import from client components
 * (lib/site-mode.ts reaches the database). The schema enum is built from this.
 */
export const SITE_MODES = ["open", "login", "closed"] as const;

export type SiteMode = (typeof SITE_MODES)[number];

export function isSiteMode(value: unknown): value is SiteMode {
  return typeof value === "string" && (SITE_MODES as readonly string[]).includes(value);
}
