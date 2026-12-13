import Link from "next/link";

import { TOUCH_TARGET_CLASS } from "../play/touch-target";

export const ADMIN_ONLY_TEXT = "Bu sayfa yalnız yöneticilere açık.";

/**
 * Shown to a signed-in user whose role is not enough for the moderation panel.
 * Deliberately static: it must not load or reveal anything about the panel.
 *
 * `adminOnly` is for a moderator who reached an admin page: the panel itself
 * is theirs, this page is not, so the text says so and the link leads back to
 * the panel. (The page answers with its message, not an HTTP 403: this project
 * keeps pages free of auth interrupts and refuses at the endpoints instead.)
 */
export function NoAccess({ adminOnly = false }: { adminOnly?: boolean } = {}) {
  if (adminOnly) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-md p-lg text-center">
        <h1 className="text-2xl font-bold">Yetkiniz yok</h1>

        <p className="max-w-text text-sm">{ADMIN_ONLY_TEXT}</p>

        <Link
          href="/moderasyon"
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm underline`}
        >
          Moderasyona dön
        </Link>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-md p-lg text-center">
      <h1 className="text-2xl font-bold">Yetkiniz yok</h1>

      <p className="max-w-text text-sm">
        Moderasyon paneli yalnızca moderatörlere ve yöneticilere açık. Hesabına bu yetkinin
        verilmesi gerekiyorsa bir yöneticiye başvur.
      </p>

      <Link
        href="/"
        className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm underline`}
      >
        Ana sayfaya dön
      </Link>
    </main>
  );
}
