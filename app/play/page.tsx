import { redirect } from "next/navigation";

import { auth } from "../../auth";
import { parseLocale } from "../../lib/texts";
import PlayClient from "./play-client";

/**
 * Oyun ekranının sunucu tarafı kapısı.
 *
 * Oyunun kendisi bir client bileşeni (play-client.tsx) — sayaç, halka ve
 * odak yönetimi tarayıcıda. Giriş kontrolünü buraya almak, giriş yapmamış
 * birinin ekranı açıp arka planda 401 yemesi yerine doğrudan giriş sayfasına
 * gitmesini sağlıyor.
 *
 * Dil `?dil=en` ile seçilir; başka her değer Türkçe. Oyun boyunca sabittir.
 */
export default async function PlayPage({
  searchParams,
}: {
  searchParams: Promise<{ dil?: string | string[] }>;
}) {
  const { dil } = await searchParams;
  const session = await auth();
  if (!session?.user) {
    redirect("/giris");
  }

  const locale = parseLocale(dil);
  // key: dil değişince (gezinme) istemci durumu ve oyun bağlantısı sıfırdan kurulsun.
  return <PlayClient key={locale} locale={locale} />;
}
