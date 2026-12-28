import { and, eq } from "drizzle-orm";

import { signOut } from "../auth";
import { questions } from "../db/schema";
import { db } from "../lib/db";
import { localePath, parseLocale, type Locale } from "../lib/texts";
import { getViewer } from "../lib/viewer";
import { HomeScreen, homeScreenPropsForSession, isEnglishPoolReady } from "./home-screen";
import { MaintenanceScreen } from "./maintenance-screen";

async function signOutToHome(rawLocale: Locale) {
  "use server";
  await signOut({ redirectTo: localePath("/", parseLocale(rawLocale)) });
}

/** Letters of active questions in the English pool; if the query fails, the pool is treated as not ready. */
async function englishPoolReady(): Promise<boolean> {
  try {
    const rows = await db
      .selectDistinct({ letter: questions.letter })
      .from(questions)
      .where(and(eq(questions.locale, "en"), eq(questions.status, "active")));
    return isEnglishPoolReady(rows.map((row) => row.letter));
  } catch {
    return false;
  }
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { lang } = await searchParams;
  const locale = parseLocale(lang);
  const { session, mode, closedToViewer } = await getViewer();
  if (closedToViewer) return <MaintenanceScreen locale={locale} />;
  // Pool query only for signed-in visitors: only they see the English play button.
  const englishReady = session?.user ? await englishPoolReady() : false;
  const guestCanPlay = mode.mode === "open";
  return (
    <HomeScreen
      {...homeScreenPropsForSession(
        session,
        signOutToHome.bind(null, locale),
        englishReady,
        guestCanPlay,
        locale,
      )}
    />
  );
}
