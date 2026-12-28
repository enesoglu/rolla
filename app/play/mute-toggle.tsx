import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { TOUCH_TARGET_CLASS } from "./touch-target";

type MuteToggleProps = {
  muted: boolean;
  onToggle: () => void;
  locale?: Locale;
};

/**
 * Sound mute/unmute icon button.
 * Carries an accessible screen-reader label and meets the 44×44 touch floor.
 * Hook-free (see answer-form.tsx).
 */
export function MuteToggle({ muted, onToggle, locale = DEFAULT_LOCALE }: MuteToggleProps) {
  const label = muted ? TEXTS[locale].game.muteOff : TEXTS[locale].game.muteOn;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={muted}
      className={`inline-flex cursor-pointer items-center justify-center rounded-control text-ink transition-transform duration-120 ease-brand hover:opacity-75 active:scale-[0.97] ${TOUCH_TARGET_CLASS}`}
    >
      {muted ? (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <line x1="22" y1="9" x2="16" y2="15" />
          <line x1="16" y1="9" x2="22" y2="15" />
        </svg>
      ) : (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      )}
      <span className="sr-only">{label}</span>
    </button>
  );
}
