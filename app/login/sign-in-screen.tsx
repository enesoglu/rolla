import Link from "next/link";

import { DEFAULT_LOCALE, localePath, TEXTS, type Locale } from "../../lib/texts";
import { AppHeader } from "../app-header";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { PRIMARY_BUTTON_CLASS, QUIET_LINK_CLASS, SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { Wordmark } from "../wordmark";

export type SignInScreenProps = {
  refused: boolean;
  googleSignInAction: () => Promise<void>;
  devSignInAction?: (() => Promise<void>) | null;
  /** When site mode is open, offer guest play directly from the sign-in screen. */
  guestCanPlay?: boolean;
  locale?: Locale;
};

export function buildSignInScreenProps(input: {
  error?: string;
  devLoginEnabled: boolean;
  guestCanPlay?: boolean;
  locale?: Locale;
  signInWithGoogle: () => Promise<void>;
  signInWithAnotherAccount: () => Promise<void>;
  signInAsDeveloper: () => Promise<void>;
}): SignInScreenProps {
  const refused = input.error === "AccessDenied";
  return {
    refused,
    googleSignInAction: refused ? input.signInWithAnotherAccount : input.signInWithGoogle,
    devSignInAction: input.devLoginEnabled ? input.signInAsDeveloper : null,
    ...(input.guestCanPlay ? { guestCanPlay: true } : {}),
    ...(input.locale && input.locale !== DEFAULT_LOCALE ? { locale: input.locale } : {}),
  };
}

/**
 * Sign-in and "Sign-in failed" screen. Hook-free; callable as
 * a plain function. Local developer sign-in is rendered only when the parent page
 * verifies dev conditions and passes `devSignInAction`, visually separated from
 * the real button.
 */
export function SignInScreen({
  refused,
  googleSignInAction,
  devSignInAction = null,
  guestCanPlay = false,
  locale = DEFAULT_LOCALE,
}: SignInScreenProps) {
  const t = TEXTS[locale].login;
  const heading = refused ? t.refusedHeading : t.heading;
  const body = refused ? t.refusedBody : t.body;
  const actionLabel = refused ? t.refusedAction : t.action;
  const playHref = localePath("/play", locale);

  return (
    <div lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader locale={locale} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start justify-between gap-8 px-5 pb-6 pt-20 sm:px-8 sm:pt-24 lg:px-16 lg:pb-10">
        <div className="flex w-full max-w-text flex-col items-start gap-5">
          <Wordmark variant="default" size="lg" />

          <h2 className="pt-3 text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[64px]">
            {heading}
          </h2>

          <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
            {body}
          </p>
        </div>

        <div className="mt-auto flex w-full max-w-text flex-col gap-3">
          <div className="flex w-full flex-col-reverse gap-3 sm:w-auto sm:flex-row sm:items-center">
            <form action={googleSignInAction} className="w-full sm:w-auto">
              <button
                type="submit"
                className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[240px]`}
              >
                {actionLabel}
              </button>
            </form>

            {guestCanPlay ? (
              <Link
                href={playHref}
                className={`${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[184px]`}
              >
                {t.playWithoutSignIn}
              </Link>
            ) : null}
          </div>

          <a href="/privacy-policy" className={QUIET_LINK_CLASS}>
            {t.privacy}
          </a>

          {devSignInAction ? (
            <div className="w-full border-t border-dashed border-line pt-4">
              <form action={devSignInAction}>
                <button
                  type="submit"
                  className={`inline-flex cursor-pointer items-center justify-center rounded-control border-2 border-dashed border-edge px-4 py-2 text-left text-sm font-medium text-quiet hover:text-ink ${TOUCH_TARGET_CLASS}`}
                >
                  {t.devSignIn}
                </button>
              </form>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
