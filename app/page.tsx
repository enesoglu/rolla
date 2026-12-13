import { and, eq } from "drizzle-orm";

import { auth, signOut } from "../auth";
import { questions } from "../db/schema";
import { db } from "../lib/db";
import { HomeScreen, homeScreenPropsForSession, isEnglishPoolReady } from "./home-screen";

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
  const session = await auth();
  // Havuz sorgusu yalnızca giriş yapmış ziyaretçi için: düğme onlarda var.
  const englishReady = session?.user ? await englishPoolReady() : false;
  return <HomeScreen {...homeScreenPropsForSession(session, signOutToHome, englishReady)} />;
}
