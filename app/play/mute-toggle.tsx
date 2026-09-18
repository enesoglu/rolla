import { TOUCH_TARGET_CLASS } from "./touch-target";

type MuteToggleProps = {
  muted: boolean;
  onToggle: () => void;
};

/**
 * "Sesi kapat / Sesi aç". Görünüm metin bağlantısı gibi kalıyor (soluk, küçük,
 * altı çizili); büyüyen tek şey tıklama alanı — dokunma hedefi tabanı (44×44).
 * Hook içermiyor (bkz. answer-form.tsx).
 */
export function MuteToggle({ muted, onToggle }: MuteToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`text-muted text-sm underline ${TOUCH_TARGET_CLASS}`}
    >
      {muted ? "Sesi aç" : "Sesi kapat"}
    </button>
  );
}
