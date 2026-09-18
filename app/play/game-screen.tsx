import { tallyRing, type RingState } from "../../lib/ring";
import { AnswerForm, type AnswerFormProps } from "./answer-form";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { ScoreLine } from "./score-line";

type GameScreenProps = {
  minutes: string;
  seconds: string;
  muted: boolean;
  onToggleMuted: () => void;
  ring: RingState;
  onSelectLetter: (letter: string) => void;
  /** null: oynanacak harf kalmadı. */
  answerForm: AnswerFormProps | null;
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
    </main>
  );
}
