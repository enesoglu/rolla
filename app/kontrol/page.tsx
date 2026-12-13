import { redirect } from "next/navigation";

import { auth } from "../../auth";
import KontrolClient from "./kontrol-client";

/**
 * Kontrol ekranının sunucu tarafı kapısı. Oyun ekranı gibi: girişi burada
 * denetlemek, giriş yapmamış üyenin ekranı açıp arka planda 401 yemesi yerine
 * doğrudan giriş sayfasına gitmesini sağlıyor. Kuyruğun kendisi uç noktada
 * (app/api/review) — burada yalnız kapı var.
 */
export default async function KontrolPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/giris");
  }

  return <KontrolClient />;
}
