import Link from "next/link";

import { checkModerationAccess, type SessionLike } from "../lib/moderation-access";
import { TOUCH_TARGET_CLASS } from "./play/touch-target";
import { Wordmark } from "./wordmark";

export type HomeScreenProps =
  | {
      signedIn: true;
      canModerate: boolean;
      signOutAction: () => Promise<void>;
    }
  | {
      signedIn: false;
    };

export function homeScreenPropsForSession(
  session: SessionLike,
  signOutAction: () => Promise<void>,
): HomeScreenProps {
  if (!session?.user) {
    return { signedIn: false };
  }
  return {
    signedIn: true,
    canModerate: checkModerationAccess(session).kind === "allowed",
    signOutAction,
  };
}

/**
 * Ana sayfa ekranı (giriş yapmış ve yapmamış durumlar). Hook içermez; düz
 * fonksiyon olarak çağrılıp element ağacı testte doğrudan incelenebilir.
 */
export function HomeScreen(props: HomeScreenProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />

        <h2 className="text-3xl leading-tight sm:text-4xl">26 harf, 5 dakika</h2>

        {props.signedIn ? (
          <>
            <p className="text-base leading-relaxed text-foreground">
              Her harf için bir tanım. Bildiğini yaz, bilmediğini pas geç, süre bitmeden geri dön.
            </p>
            <div className="flex flex-wrap items-center gap-md pt-xs">
              <Link
                href="/play"
                className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
              >
                Oyna
              </Link>
            </div>
            {/* Oynadığı soruları denetleme kapısı: her giriş yapmış üyede. */}
            <Link
              href="/kontrol"
              className={`inline-flex items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
            >
              Soruları kontrol et
            </Link>
          </>
        ) : (
          <>
            <p className="text-base leading-relaxed text-foreground">
              rolla şimdilik davetlilere açık. Davet edilen hesabınla giriş yap.
            </p>
            <div className="flex flex-wrap items-center gap-md pt-xs">
              <Link
                href="/giris"
                className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
              >
                Giriş yap
              </Link>
            </div>
          </>
        )}
      </div>

      {props.signedIn ? (
        <div className="mt-auto flex flex-wrap items-center gap-x-lg gap-y-xs pt-lg">
          {props.canModerate ? (
            <Link
              href="/moderasyon"
              className={`inline-flex items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
            >
              Moderasyon
            </Link>
          ) : null}
          <form action={props.signOutAction}>
            <button
              type="submit"
              className={`inline-flex cursor-pointer items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
            >
              Çıkış yap
            </button>
          </form>
        </div>
      ) : null}
    </main>
  );
}
