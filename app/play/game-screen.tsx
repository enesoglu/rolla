import type { Ref } from "react";

import { tallyRing, type RingState } from "../../lib/ring";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { AnswerForm, type AnswerFormProps } from "./answer-form";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { ScoreLine } from "./score-line";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type GameScreenProps = {
  /** Oyunun dili; verilmezse Türkçe. Alan `lang` ile işaretlenir. */
  locale?: Locale;
  minutes: string;
  seconds: string;
  muted: boolean;
  onToggleMuted: () => void;
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** Klavye açık: halka yerine tek satırlık şerit (bkz. compact-view.ts). */
  compact?: boolean;
  trackRef?: Ref<HTMLDivElement>;
  /** null: oynanacak harf kalmadı. */
  answerForm: AnswerFormProps | null;
  /**
   * Oyunu bitirme isteği başarısız olduysa (bkz. lib/finish-flow.ts): mesaj ve
   * elle tekrar deneme; yoksa null. `busy`: tekrar deneme uçuyor.
   */
  finishFailure: { message: string; busy: boolean; onRetry: () => void } | null;
};

/**
 * Oyun sırasındaki ekranın TÜM işaretlemesi tek yerde. State PlayClient'ta;
 * bu bileşen hook içermiyor ve alt bileşenleri de öyle, bu yüzden testte
 * bütün ekran açılıp içindeki her interaktif öğe bir arada denetlenebiliyor
 * (bkz. game-screen.test.tsx). Ekrana yeni bir buton eklenecekse buraya ya da
 * alt bileşenlerden birine eklenir ve dokunma hedefi tabanını taşımalıdır.
 */
export function GameScreen({
  locale = DEFAULT_LOCALE,
  minutes,
  seconds,
  muted,
  onToggleMuted,
  ring,
  onSelectLetter,
  compact = false,
  trackRef,
  answerForm,
  finishFailure,
}: GameScreenProps) {
  return (
    <main
      lang={TEXTS[locale].lang}
      data-compact={compact || undefined}
      className="game-screen flex min-h-dvh flex-col items-center gap-sm px-xs py-sm sm:gap-md sm:p-lg"
    >
      <div className="loop-width flex w-full items-center justify-between gap-md px-xs">
        <div className="font-display text-2xl font-bold tracking-wide tabular-nums">
          {minutes}:{seconds}
        </div>
        <MuteToggle muted={muted} onToggle={onToggleMuted} locale={locale} />
      </div>

      <ScoreLine {...tallyRing(ring)} locale={locale} />

      <LetterRing
        ring={ring}
        onSelectLetter={onSelectLetter}
        trackRef={trackRef}
        locale={locale}
        clue={answerForm ? answerForm.clue : null}
      />

      {answerForm ? (
        <AnswerForm {...answerForm} locale={locale} />
      ) : (
        <p className="text-muted">{TEXTS[locale].game.noLettersLeft}</p>
      )}

      {finishFailure ? (
        <div className="flex flex-col items-center gap-sm">
          <p role="alert" className="text-danger text-sm">
            {finishFailure.message}
          </p>
          {/*
            Aynı kalıp: gerçek `disabled` değil aria-disabled (kilit finish-flow'da).
            Otomatik (süre dolunca) denemeler başarısız olduktan sonra susar; bu
            düğme oyuncunun elle tekrar denemesi.
          */}
          <button
            type="button"
            onClick={finishFailure.onRetry}
            aria-disabled={finishFailure.busy}
            className={`rounded-plate border border-border bg-surface px-md py-sm font-semibold aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            {TEXTS[locale].game.retry}
          </button>
        </div>
      ) : null}
    </main>
  );
}
