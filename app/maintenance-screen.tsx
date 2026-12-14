import Link from "next/link";

import { TOUCH_TARGET_CLASS } from "./play/touch-target";
import { Wordmark } from "./wordmark";

/**
 * Shown on player pages while the site mode is `closed` (lib/site-mode.ts).
 * Moderators and admins never see it. Hook-free, like the other screens.
 */
export function MaintenanceScreen() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />
        <h2 className="text-3xl leading-tight sm:text-4xl">Kısa bir aradayız</h2>
        <p className="text-base leading-relaxed text-foreground">
          rolla şu an bakımda. Biraz sonra tekrar dene.
        </p>
      </div>
      <div className="mt-auto pt-lg">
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
