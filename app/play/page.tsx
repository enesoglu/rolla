import { redirect } from "next/navigation";

import { auth } from "../../auth";
import PlayClient from "./play-client";

/**
 * Oyun ekranının sunucu tarafı kapısı.
 *
 * Oyunun kendisi bir client bileşeni (play-client.tsx) — sayaç, halka ve
 * odak yönetimi tarayıcıda. Giriş kontrolünü buraya almak, giriş yapmamış
 * birinin ekranı açıp arka planda 401 yemesi yerine doğrudan giriş sayfasına
 * gitmesini sağlıyor.
 */
export default async function PlayPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/giris");
  }

  return <PlayClient />;
}
