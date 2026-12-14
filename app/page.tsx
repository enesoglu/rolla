import { and, eq } from "drizzle-orm";

import { signOut } from "../auth";
import { questions } from "../db/schema";
import { db } from "../lib/db";
import { getViewer } from "../lib/viewer";
import { HomeScreen, homeScreenPropsForSession, isEnglishPoolReady } from "./home-screen";
import { MaintenanceScreen } from "./maintenance-screen";

async function signOutToHome() {
  "use server";
  await signOut({ redirectTo: "/" });
}

/** İngilizce havuzdaki etkin soruların harfleri; sorgu düşerse havuz hazır sayılmaz. */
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

export default async function HomePage() {
  const { session, mode, closedToViewer } = await getViewer();
  if (closedToViewer) return <MaintenanceScreen />;
  // Havuz sorgusu yalnızca giriş yapmış ziyaretçi için: düğme onlarda var.
  const englishReady = session?.user ? await englishPoolReady() : false;
  const guestCanPlay = mode.mode === "open";
  return (
    <HomeScreen
      {...homeScreenPropsForSession(session, signOutToHome, englishReady, guestCanPlay)}
    />
  );
}
