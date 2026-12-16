import { redirect } from "next/navigation";

import { auth } from "../../auth";
import { checkModerationAccess } from "../../lib/moderation-access";
import KontrolClient from "./kontrol-client";

/**
 * Kontrol ekranının sunucu tarafı kapısı. Sözlük kontrolü moderasyona özel:
 * giriş yapmamış ziyaretçi /giris'e, normal üye ana sayfaya gider. Kuyruğun
 * kendisi uç noktada (app/api/review) ve o da aynı rolü ister; burada yalnız
 * kapı var. Moderatörler kapalı modda da geçtiği için mod burada sorulmaz.
 */
export default async function KontrolPage() {
  const session = await auth();
  const access = checkModerationAccess(session);
  if (access.kind === "unauthenticated") {
    redirect("/giris");
  }
  if (access.kind !== "allowed") {
    redirect("/");
  }

  return <KontrolClient />;
}
