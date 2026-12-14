/**
 * The site mode: who may play.
 *
 * - open: guests play without signing in; anyone may sign in with Google.
 * - login: playing needs a Google sign-in.
 * - closed: a maintenance screen for everyone except moderators and admins.
 *
 * The mode lives in one `site_settings` row so an admin can switch it from the
 * panel without a restart. `ROLLA_SITE_MODE`, when set to a valid mode, wins
 * over the row: the way back in when the panel itself is unreachable. No row
 * means `login`, the safe choice for a fresh database.
 */
import { and, eq, sql } from "drizzle-orm";

import { siteMode, siteSettings } from "../db/schema";
import { db } from "./db";

export type SiteMode = (typeof siteMode.enumValues)[number];
export const SITE_MODES: readonly SiteMode[] = siteMode.enumValues;

export type SiteModeState = {
  mode: SiteMode;
  source: "env" | "db" | "default";
  changedAt: Date | null;
  /** null for an automatic change or when nothing was stored. */
  changedBy: string | null;
  reason: string | null;
};

/** The row the app uses. Tests pass their own key. */
export const SITE_SETTINGS_KEY = "site";

export function isSiteMode(value: unknown): value is SiteMode {
  return typeof value === "string" && (SITE_MODES as readonly string[]).includes(value);
}

let warnedValue: string | undefined;

function envOverride(): SiteMode | null {
  const raw = process.env.ROLLA_SITE_MODE?.trim();
  if (!raw) return null;
  if (isSiteMode(raw)) return raw;
  if (warnedValue !== raw) {
    warnedValue = raw;
    console.warn(`[site-mode] ROLLA_SITE_MODE="${raw}" is not open, login or closed; ignored.`);
  }
  return null;
}

export async function getSiteMode(key: string = SITE_SETTINGS_KEY): Promise<SiteModeState> {
  const [row] = await db
    .select({
      mode: siteSettings.mode,
      changedAt: siteSettings.changedAt,
      changedBy: siteSettings.changedBy,
      reason: siteSettings.reason,
    })
    .from(siteSettings)
    .where(eq(siteSettings.key, key))
    .limit(1);

  const history = row
    ? { changedAt: row.changedAt, changedBy: row.changedBy, reason: row.reason }
    : { changedAt: null, changedBy: null, reason: null };

  const override = envOverride();
  if (override) return { mode: override, source: "env", ...history };
  if (row) return { mode: row.mode, source: "db", ...history };
  return { mode: "login", source: "default", ...history };
}

export async function setSiteMode(
  mode: SiteMode,
  changedBy: string | null,
  reason: string,
  key: string = SITE_SETTINGS_KEY,
): Promise<void> {
  await db
    .insert(siteSettings)
    .values({ key, mode, changedBy, reason })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { mode, changedBy, reason, changedAt: sql`now()` },
    });
}

/**
 * The guest fuse: open → login, never anything else. One conditional UPDATE,
 * so of two racing trips exactly one changes the row. True if this call did.
 */
export async function tripFuse(reason: string, key: string = SITE_SETTINGS_KEY): Promise<boolean> {
  const changed = await db
    .update(siteSettings)
    .set({ mode: "login", changedBy: null, reason, changedAt: sql`now()` })
    .where(and(eq(siteSettings.key, key), eq(siteSettings.mode, "open")))
    .returning({ key: siteSettings.key });
  return changed.length > 0;
}
