import type { CSSProperties, Ref } from "react";
import Link from "next/link";

import { ALPHABETS } from "../../lib/alphabet";
import { rateLimitedMessage } from "../../lib/resolve-answer";
import { DEFAULT_LOCALE, localePath, TEXTS, type Locale } from "../../lib/texts";
import { AppHeader } from "../app-header";
import { DecorativeHomeLoop } from "../home-screen";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { Wordmark } from "../wordmark";
import { emptyLoopCells, loopCell, type LoopCell } from "./loop-layout";
import { EmptyPlate, StaticPlate, type StaticPlateState } from "./plate";

type LoadingSlotStyle = CSSProperties & {
  "--loop-row": number;
  "--loop-col": number;
};

function loadingSlotStyle(cell: LoopCell): LoadingSlotStyle {
  return {
    "--loop-row": cell.row,
    "--loop-col": cell.col,
  };
}

/** First 11 letters (A..K) appear laid out while L..Z stay muted during loading. */
const LAID_OUT_COUNT = 11;

/** Loading announcement copy; both the live region and loading screen use the same text. */
export const LOADING_STATUS_TEXT = TEXTS.tr.start.loading;

/**
 * The play page's SINGLE live region. Stays mounted across all phases; when
 * loading starts its text becomes "Harfler diziliyor" and clears when done.
 * Mounting the region already populated can cause screen readers to miss the
 * announcement — hence it lives permanently here rather than on LoadingScreen.
 * Hook-free.
 */
export function PlayLiveRegion({
  loading,
  countdown = null,
  locale = DEFAULT_LOCALE,
}: {
  loading: boolean;
  countdown?: number | null;
  locale?: Locale;
}) {
  return (
    <div role="status" lang={TEXTS[locale].lang} className="sr-only">
      {loading ? TEXTS[locale].start.loading : (countdown ?? "")}
    </div>
  );
}

/**
 * Rules and the Start button. Nothing runs until Start is pressed. Hook-free.
 */
export function ReadyScreen({
  onStart,
  startButtonRef,
  locale = DEFAULT_LOCALE,
}: {
  onStart: () => void;
  startButtonRef?: Ref<HTMLButtonElement>;
  locale?: Locale;
}) {
  const t = TEXTS[locale].start;
  const rules: { state: StaticPlateState; letter: string; text: string }[] = [
    { state: "current", letter: "a", text: t.readyRules.type },
    { state: "passed", letter: "b", text: t.readyRules.pass },
    { state: "correct", letter: "c", text: t.readyRules.order },
    { state: "idle", letter: "5", text: t.readyRules.time },
  ];

  return (
    <div lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader locale={locale} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-5 pb-6 pt-1 sm:px-8 lg:px-16 lg:pb-10">
        <div className="flex flex-1 flex-col lg:my-auto lg:flex-none lg:flex-row-reverse lg:items-center lg:justify-between lg:gap-12">
          <div aria-hidden="true" className="hidden lg:block">
            <DecorativeHomeLoop locale={locale} />
          </div>

          <div className="flex flex-1 flex-col items-start gap-7 lg:max-w-[540px] lg:flex-none">
            <h1 className="text-[44px] font-extrabold leading-[1.04] tracking-[-0.035em] text-ink sm:text-[56px] lg:text-[72px]">
              {t.readyTitle}
            </h1>
            <ul id="ready-rules" className="flex flex-col gap-5">
              {rules.map(({ state, letter, text }) => (
                <li key={state} className="flex items-center gap-4">
                  {StaticPlate({ letter, state, locale })}
                  <span className="max-w-[44ch] text-[17px] leading-[1.45] text-ink lg:text-[19px]">
                    {text}
                  </span>
                </li>
              ))}
            </ul>
            <button
              ref={startButtonRef}
              type="button"
              onClick={onStart}
              aria-describedby="ready-rules"
              className={`${PRIMARY_BUTTON_CLASS} mt-auto h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px] lg:mt-2`}
            >
              {t.begin}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Loading screen shown while starting a game, and during the 3-2-1 before it.
 * Visible naturally while `/api/game` is in flight (no artificial delay).
 * Plates are non-button decorative spans hidden from screen readers;
 * PlayLiveRegion makes the "Harfler diziliyor" announcement. Hook-free.
 */
export function LoadingScreen({
  compact = false,
  countdown = null,
  locale = DEFAULT_LOCALE,
}: { compact?: boolean; countdown?: number | null; locale?: Locale } = {}) {
  const alphabet = ALPHABETS[locale];
  const empties = emptyLoopCells(alphabet.length);
  const t = TEXTS[locale].start;

  return (
    <main
      lang={TEXTS[locale].lang}
      data-compact={compact || undefined}
      className="game-screen flex min-h-dvh flex-col items-center bg-paper text-ink"
    >
      {compact ? null : <AppHeader locale={locale} />}

      <div className="mx-auto my-auto flex w-full max-w-[1440px] flex-col items-center gap-6 px-5 py-6 sm:px-8 lg:px-16">
        <div className="plate-loop">
          <div className="plate-loop-track" aria-hidden="true">
            {alphabet.map((letter, index) =>
              StaticPlate({
                plateKey: `loading-${letter}`,
                letter,
                state: index < LAID_OUT_COUNT ? "idle" : "not-in-game",
                locale,
                className: "plate-loop-slot h-full w-full",
                style: loadingSlotStyle(loopCell(index, alphabet.length)),
              }),
            )}
            {empties.map((cell, index) =>
              EmptyPlate({
                plateKey: `loading-empty-${index}`,
                className: "plate-loop-slot plate-loop-empty",
                style: loadingSlotStyle(cell),
              }),
            )}
          </div>
          <div className="plate-loop-clue items-center justify-center text-center">
            {countdown === null ? (
              <p className="plate-loop-clue-text m-auto text-center text-[24px] lg:text-[32px]">
                {t.loading}
              </p>
            ) : (
              <p
                aria-hidden="true"
                className="m-auto text-[120px] font-extrabold leading-none tracking-[-0.03em] tabular-nums lg:text-[200px]"
              >
                {countdown}
              </p>
            )}
          </div>
        </div>

        <p className="text-center text-[16px] text-quiet">{t.loadingNote}</p>
      </div>
    </main>
  );
}

export type StartErrorScreenProps = {
  onRetry: () => void;
  busy?: boolean;
  /** Wait seconds returned by the server when game start was rejected with 429. */
  rateLimitSeconds?: number;
  locale?: Locale;
};

/**
 * Screen shown when starting a game fails.
 * Triggers `onRetry` to request a new game without reloading the page. When rate
 * limited, displays the wait time instead of generic error copy. Hook-free.
 */
export function StartErrorScreen({
  onRetry,
  busy = false,
  rateLimitSeconds,
  locale = DEFAULT_LOCALE,
}: StartErrorScreenProps) {
  const t = TEXTS[locale].start;
  function handleRetry() {
    if (busy) return;
    onRetry();
  }

  return (
    <div lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader locale={locale} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start justify-between gap-8 px-5 pb-6 pt-20 sm:px-8 sm:pt-24 lg:px-16 lg:pb-10">
        <div className="flex w-full max-w-text flex-col items-start gap-5">
          <Wordmark variant="warning" size="lg" />

          <h2 className="pt-3 text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[64px]">
            {t.errorTitle}
          </h2>

          <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
            {rateLimitSeconds !== undefined
              ? rateLimitedMessage(rateLimitSeconds, locale)
              : t.errorBody}
          </p>
        </div>

        <div className="mt-auto flex w-full max-w-text flex-col-reverse gap-3 sm:w-auto sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={handleRetry}
            aria-disabled={busy}
            className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
          >
            {t.retry}
          </button>
          <Link
            href={localePath("/", locale)}
            className={`${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[180px]`}
          >
            {t.home}
          </Link>
        </div>
      </main>
    </div>
  );
}
