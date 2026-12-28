import Link from "next/link";

import { DEFAULT_LOCALE, localePath, TEXTS, type Locale } from "../lib/texts";
import { AppHeader } from "./app-header";
import { PRIMARY_BUTTON_CLASS, QUIET_LINK_CLASS } from "./ui-classes";
import { Wordmark } from "./wordmark";

export type MaintenanceScreenProps = {
  locale?: Locale;
};

/**
 * Shown on player pages while the site mode is `closed` (lib/site-mode.ts).
 * Moderators and admins never see it. Hook-free.
 */
export function MaintenanceScreen({ locale = DEFAULT_LOCALE }: MaintenanceScreenProps = {}) {
  const t = TEXTS[locale].maintenance;

  return (
    <div lang={TEXTS[locale].lang} className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader locale={locale} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start justify-between gap-8 px-5 pb-6 pt-20 sm:px-8 sm:pt-24 lg:px-16 lg:pb-10">
        <div className="flex w-full max-w-text flex-col items-start gap-5">
          <Wordmark variant="muted" size="lg" />

          <h2 className="pt-3 text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[64px]">
            {t.heading}
          </h2>

          <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
            {t.body}
          </p>
        </div>

        <div className="mt-auto flex w-full max-w-text flex-col items-start gap-3">
          <a
            href={localePath("/", locale)}
            className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
          >
            {t.retry}
          </a>
          <Link href="/privacy-policy" className={QUIET_LINK_CLASS}>
            {t.privacy}
          </Link>
        </div>
      </main>
    </div>
  );
}
