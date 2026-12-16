import Link from "next/link";

import { ENGLISH_ALPHABET } from "../lib/alphabet";
import { checkModerationAccess, type SessionLike } from "../lib/moderation-access";
import { TEXTS } from "../lib/texts";
import { TOUCH_TARGET_CLASS } from "./play/touch-target";
import { Wordmark } from "./wordmark";

export type HomeScreenProps =
  | {
      signedIn: true;
      canModerate: boolean;
      /** English pool has active questions for all 25 letters: show the second play button. */
      englishReady?: boolean;
      signOutAction: () => Promise<void>;
    }
  | {
      signedIn: false;
      /** Site mode is open: guests may play without signing in. */
      guestCanPlay: boolean;
    };

/**
 * The English game opens only when the pool covers every letter: a game built
 * from an incomplete pool cannot show all 25 letters. `activeLetters` are the
 * letters of active questions in the English pool (duplicates allowed).
 */
export function isEnglishPoolReady(activeLetters: readonly string[]): boolean {
  const present = new Set(activeLetters);
  return ENGLISH_ALPHABET.every((letter) => present.has(letter));
}

export function homeScreenPropsForSession(
  session: SessionLike,
  signOutAction: () => Promise<void>,
  englishReady = false,
  guestCanPlay = false,
): HomeScreenProps {
  if (!session?.user) {
    return { signedIn: false, guestCanPlay };
  }
  return {
    signedIn: true,
    canModerate: checkModerationAccess(session).kind === "allowed",
    ...(englishReady ? { englishReady: true } : {}),
    signOutAction,
  };
}

/**
 * Home screen (signed-in and signed-out states). Hook-free; can be called as a
 * plain function and its element tree inspected directly in tests.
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
            <div className="flex flex-col items-start gap-sm pt-xs">
              <Link
                href="/play"
                className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
              >
                {props.englishReady ? TEXTS.tr.home.play : "Oyna"}
              </Link>
              {props.englishReady ? (
                <Link
                  href="/play?lang=en"
                  lang={TEXTS.en.lang}
                  className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
                >
                  {TEXTS.en.home.play}
                </Link>
              ) : null}
            </div>
            {/* Clue review is restricted to moderators and admins. */}
            {props.canModerate ? (
              <Link
                href="/review"
                className={`inline-flex items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
              >
                Soruları kontrol et
              </Link>
            ) : null}
          </>
        ) : props.guestCanPlay ? (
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
              <Link
                href="/login"
                className={`inline-flex items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
              >
                Google ile giriş yap
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-base leading-relaxed text-foreground">
              Oynamak için Google hesabınla giriş yap.
            </p>
            <div className="flex flex-wrap items-center gap-md pt-xs">
              <Link
                href="/login"
                className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
              >
                Giriş yap
              </Link>
            </div>
          </>
        )}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-lg gap-y-xs pt-lg">
        {props.signedIn && props.canModerate ? (
          <Link
            href="/moderation"
            className={`inline-flex items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
          >
            Moderasyon
          </Link>
        ) : null}
        {props.signedIn ? (
          <form action={props.signOutAction}>
            <button
              type="submit"
              className={`inline-flex cursor-pointer items-center font-bold text-accent hover:underline ${TOUCH_TARGET_CLASS}`}
            >
              Çıkış yap
            </button>
          </form>
        ) : null}
        <Link
          href="/privacy-policy"
          className={`inline-flex items-center text-sm text-muted hover:underline ${TOUCH_TARGET_CLASS}`}
        >
          Gizlilik politikası
        </Link>
      </div>
    </main>
  );
}
