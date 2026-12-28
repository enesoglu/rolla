import { redirect } from "next/navigation";

import { getViewer } from "../../lib/viewer";
import { localePath, parseLocale } from "../../lib/texts";
import { MaintenanceScreen } from "../maintenance-screen";
import PlayClient from "./play-client";

/**
 * Server-side gate for the play screen.
 *
 * The game itself is a client component (play-client.tsx) — timer, ring and
 * focus management live in the browser. Checking sign-in here sends an
 * unauthenticated visitor straight to the login page instead of opening the
 * screen and hitting a background 401.
 *
 * Locale is selected via `?lang=en`; anything else falls back to Turkish. It is
 * fixed for the lifetime of the game.
 */
export default async function PlayPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { lang } = await searchParams;
  const locale = parseLocale(lang);
  const { session, mode, closedToViewer } = await getViewer();
  if (closedToViewer) return <MaintenanceScreen locale={locale} />;
  // Guests play only while the site is open; otherwise sign-in comes first.
  const signedIn = Boolean(session?.user);
  if (!signedIn && mode.mode !== "open") {
    redirect(localePath("/login", locale));
  }

  // key: reset client state and wiring from scratch when locale changes across navigations.
  return <PlayClient key={locale} locale={locale} signedIn={signedIn} />;
}
