import Link from "next/link";

import { AppHeader } from "../app-header";
import { SECONDARY_BUTTON_CLASS } from "../ui-classes";
import { Wordmark } from "../wordmark";

export const ADMIN_ONLY_TEXT = "Bu sayfa yalnız yöneticilere açık.";

/**
 * Shown to a signed-in user whose role is not enough for the moderation panel.
 * Deliberately static: it must not load or reveal anything about the panel.
 * It looks like the sign-in page: shared header, wordmark, heading, one sentence,
 * one action link.
 *
 * `adminOnly` is for a moderator who reached an admin page: the panel itself
 * is theirs, this page is not, so the text says so and the link leads back to
 * the panel. (The page answers with its message, not an HTTP 403: this project
 * keeps pages free of auth interrupts and refuses at the endpoints instead.)
 */
export function NoAccess({ adminOnly = false }: { adminOnly?: boolean } = {}) {
  const body = adminOnly
    ? ADMIN_ONLY_TEXT
    : "Moderasyon paneli yalnızca moderatörlere ve yöneticilere açık. Hesabına bu yetkinin verilmesi gerekiyorsa bir yöneticiye başvur.";

  return (
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start justify-between gap-8 px-5 pb-6 pt-20 sm:px-8 sm:pt-24 lg:px-16 lg:pb-10">
        <div className="flex w-full max-w-text flex-col items-start gap-5">
          <Wordmark variant="default" size="lg" />

          <h2 className="pt-3 text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[64px]">
            Yetkiniz yok
          </h2>

          <p className="max-w-[44ch] text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
            {body}
          </p>
        </div>

        <div className="mt-auto flex w-full max-w-text flex-col items-start gap-3">
          <Link
            href={adminOnly ? "/moderation" : "/"}
            className={`${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[18px] sm:w-auto sm:min-w-[200px]`}
          >
            {adminOnly ? "Moderasyona dön" : "Ana sayfaya dön"}
          </Link>
        </div>
      </main>
    </div>
  );
}
