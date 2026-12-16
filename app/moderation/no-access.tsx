import Link from "next/link";

import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { Wordmark } from "../wordmark";

export const ADMIN_ONLY_TEXT = "Bu sayfa yalnız yöneticilere açık.";

/**
 * Shown to a signed-in user whose role is not enough for the moderation panel.
 * Deliberately static: it must not load or reveal anything about the panel.
 * It looks like the sign-in page: wordmark, heading, one sentence, one link.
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
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />

        <h2 className="text-3xl leading-tight sm:text-4xl">Yetkiniz yok</h2>

        <p className="text-base leading-relaxed text-foreground">{body}</p>

        <Link
          href={adminOnly ? "/moderation" : "/"}
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent hover:underline`}
        >
          {adminOnly ? "Moderasyona dön" : "Ana sayfaya dön"}
        </Link>
      </div>
    </main>
  );
}
