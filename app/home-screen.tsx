import type { CSSProperties } from "react";
import Link from "next/link";

import { ALPHABETS, ENGLISH_ALPHABET } from "../lib/alphabet";
import { checkModerationAccess, type SessionLike } from "../lib/moderation-access";
import { DEFAULT_LOCALE, localePath, TEXTS, type Locale } from "../lib/texts";
import { AppHeader } from "./app-header";
import { emptyLoopCells, loopCell } from "./play/loop-layout";
import { EmptyPlate, StaticPlate } from "./play/plate";
import { PRIMARY_BUTTON_CLASS, QUIET_LINK_CLASS, SECONDARY_BUTTON_CLASS } from "./ui-classes";
import { Wordmark } from "./wordmark";

export type HomeScreenProps =
  | {
      signedIn: true;
      canModerate: boolean;
      /** English pool has active questions for all 25 letters: show the second play button. */
      englishReady?: boolean;
      signOutAction: () => Promise<void>;
      locale?: Locale;
    }
  | {
      signedIn: false;
      /** Site mode is open: guests may play without signing in. */
      guestCanPlay: boolean;
      locale?: Locale;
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
  locale: Locale = DEFAULT_LOCALE,
): HomeScreenProps {
  if (!session?.user) {
    return { signedIn: false, guestCanPlay, ...(locale !== DEFAULT_LOCALE ? { locale } : {}) };
  }
  return {
    signedIn: true,
    canModerate: checkModerationAccess(session).kind === "allowed",
    ...(englishReady ? { englishReady: true } : {}),
    signOutAction,
    ...(locale !== DEFAULT_LOCALE ? { locale } : {}),
  };
}

type HomeLoopSlotStyle = CSSProperties & {
  "--loop-row": number;
  "--loop-col": number;
};

export function DecorativeHomeLoop({ locale }: { locale: Locale }) {
  const alphabet = ALPHABETS[locale];
  const empties = emptyLoopCells(alphabet.length);

  return (
    <div className="home-loop shrink-0">
      {alphabet.map((letter, index) => {
        const cell = loopCell(index, alphabet.length);
        const style: HomeLoopSlotStyle = { "--loop-row": cell.row, "--loop-col": cell.col };
        return StaticPlate({
          plateKey: `home-${letter}`,
          letter,
          state: index === 0 ? "current" : "idle",
          locale,
          className: "plate-loop-slot h-full w-full",
          style,
        });
      })}
      {empties.map((cell, index) =>
        EmptyPlate({
          plateKey: `home-empty-${index}`,
          className: "plate-loop-slot h-full w-full",
          style: { "--loop-row": cell.row, "--loop-col": cell.col } as HomeLoopSlotStyle,
        }),
      )}
      <div className="col-start-2 col-end-8 row-start-2 row-end-7 flex items-center justify-center">
        <Wordmark variant="idle" size="loop" />
      </div>
    </div>
  );
}

/**
 * Home screen (signed-in and signed-out states).
 * Hook-free; can be called as a plain function and its element tree inspected in tests.
 */
export function HomeScreen(props: HomeScreenProps) {
  const locale = props.locale ?? DEFAULT_LOCALE;
  const t = TEXTS[locale].home;
  /** The page's own language comes first; the other game is the second button. */
  const otherLocale: Locale = locale === "en" ? "tr" : "en";
  const playHref = localePath("/play", locale);
  const loginHref = localePath("/login", locale);

  return (
    <div lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader locale={locale} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between px-5 pb-6 pt-1 sm:px-8 lg:px-16 lg:pb-10">
        <div className="flex flex-1 flex-col gap-7 lg:my-auto lg:flex-none lg:flex-row-reverse lg:items-center lg:justify-between lg:gap-12">
          <div className="flex justify-center lg:justify-end">
            <DecorativeHomeLoop locale={locale} />
          </div>

          <div className="flex flex-1 flex-col items-start gap-4 lg:max-w-[540px] lg:flex-none lg:gap-6">
            <h2 className="text-[56px] font-extrabold leading-[0.98] tracking-[-0.035em] text-ink sm:text-[72px] lg:text-[96px]">
              <span className="block">{t.headlineTop} </span>
              <span className="block">{t.headlineBottom}</span>
            </h2>

            {props.signedIn ? (
              <>
                <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet lg:text-[20px]">
                  {t.body}
                </p>
                <div className="mt-auto flex w-full flex-col-reverse gap-3 pt-4 sm:w-auto sm:flex-row sm:items-center lg:mt-0 lg:gap-4 lg:pt-3">
                  <Link
                    href={playHref}
                    className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
                  >
                    {props.englishReady ? t.play : t.playSingle}
                  </Link>
                  {props.englishReady ? (
                    <Link
                      href={localePath("/play", otherLocale)}
                      lang={TEXTS[otherLocale].lang}
                      className={`${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
                    >
                      {TEXTS[otherLocale].home.play}
                    </Link>
                  ) : null}
                </div>
                {props.canModerate ? (
                  <Link href="/review" className={QUIET_LINK_CLASS}>
                    {t.reviewClues}
                  </Link>
                ) : null}
              </>
            ) : props.guestCanPlay ? (
              <>
                <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet lg:text-[20px]">
                  {t.body}
                </p>
                {/* DOM order keeps Oyna first; flex-col-reverse puts Oyna in the bottom thumb zone on phones. */}
                <div className="mt-auto flex w-full flex-col-reverse gap-3 pt-4 sm:w-auto sm:flex-row sm:items-center lg:mt-0 lg:gap-4 lg:pt-3">
                  <Link
                    href={playHref}
                    className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
                  >
                    {t.playSingle}
                  </Link>
                  <Link
                    href={loginHref}
                    className={`${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[228px]`}
                  >
                    {t.signInGoogle}
                  </Link>
                </div>
              </>
            ) : (
              <>
                <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet lg:text-[20px]">
                  {t.signInBody}
                </p>
                <div className="mt-auto flex w-full flex-col gap-3 pt-4 sm:w-auto sm:flex-row sm:items-center lg:mt-0 lg:pt-3">
                  <Link
                    href={loginHref}
                    className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
                  >
                    {t.signIn}
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 pt-2 lg:mt-8">
          {props.signedIn && props.canModerate ? (
            <Link href="/moderation" className={QUIET_LINK_CLASS}>
              {t.moderation}
            </Link>
          ) : null}
          {props.signedIn ? (
            <form action={props.signOutAction}>
              <button type="submit" className={QUIET_LINK_CLASS}>
                {t.signOut}
              </button>
            </form>
          ) : null}
          <Link href="/privacy-policy" className={QUIET_LINK_CLASS}>
            {t.privacy}
          </Link>
        </footer>
      </main>
    </div>
  );
}
