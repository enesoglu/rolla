import { tallyRing, type RingState } from "../../lib/ring";
import { AnswerForm, type AnswerFormProps } from "./answer-form";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { ScoreLine } from "./score-line";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type GameScreenProps = {
  minutes: string;
  seconds: string;
  muted: boolean;
  onToggleMuted: () => void;
  ring: RingState;
  onSelectLetter: (letter: string) => void;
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
  minutes,
  seconds,
  muted,
  onToggleMuted,
  ring,
  onSelectLetter,
  answerForm,
  finishFailure,
}: GameScreenProps) {
  return (
    <main className="flex min-h-screen flex-col items-center gap-lg p-lg">
      <div className="flex items-center gap-md">
        <div className="text-2xl font-bold">
          {minutes}:{seconds}
        </div>
        <MuteToggle muted={muted} onToggle={onToggleMuted} />
      </div>

      <ScoreLine {...tallyRing(ring)} />

      <LetterRing ring={ring} onSelectLetter={onSelectLetter} />

      {answerForm ? <AnswerForm {...answerForm} /> : <p>Sıradaki harf yok.</p>}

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
            className={`rounded-md border border-border bg-surface px-md py-sm aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
          >
            Tekrar dene
          </button>
        </div>
      ) : null}
    </main>
  );
}
