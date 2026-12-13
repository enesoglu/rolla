import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type MuteToggleProps = {
  muted: boolean;
  onToggle: () => void;
  locale?: Locale;
};

/**
 * "Sesi kapat / Sesi aç". Görünüm metin bağlantısı gibi kalıyor (soluk, küçük,
 * altı çizili); büyüyen tek şey tıklama alanı — dokunma hedefi tabanı (44×44).
 * Hook içermiyor (bkz. answer-form.tsx).
 */
export function MuteToggle({ muted, onToggle, locale = DEFAULT_LOCALE }: MuteToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`rounded-sm px-xs text-muted text-sm underline underline-offset-4 hover:text-foreground ${TOUCH_TARGET_CLASS}`}
    >
      {muted ? TEXTS[locale].game.muteOff : TEXTS[locale].game.muteOn}
    </button>
  );
}
