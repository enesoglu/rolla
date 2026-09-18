import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { auth, signIn } from "../../auth";
import { createDevSession, DEV_SESSION_COOKIE, isDevLoginEnabled } from "../../lib/dev-login";

/**
 * Giriş sayfası. Pilot kapalı devre olduğu için tek bir sağlayıcı var ve
 * davetli olmayan biri girdiğinde Auth.js buraya `?error=AccessDenied` ile
 * geri döner — o durumu sessizce yutmak yerine açıkça söylüyoruz.
 */
export default async function GirisPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await auth();
  if (session?.user) {
    redirect("/play");
  }

  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-md p-lg text-center">
      <h1 className="text-2xl font-bold">rolla</h1>

      {error === "AccessDenied" ? (
        <p className="max-w-text text-sm">
          Bu hesap davetli listesinde değil. rolla şu an kapalı bir grupla
          deneniyor; davetin varsa hangi hesapla giriş yaptığını kontrol et.
        </p>
      ) : (
        <p className="max-w-text text-sm">
          rolla şimdilik davetlilere açık. Oynamak için giriş yap.
        </p>
      )}

      <form
        action={async () => {
          "use server";
          await signIn("google", { redirectTo: "/play" });
        }}
      >
        <button
          type="submit"
          className="rounded-md bg-accent px-lg py-sm text-accent-foreground"
        >
          Google ile giriş yap
        </button>
      </form>

      {isDevLoginEnabled() ? (
        <form
          action={async () => {
            "use server";
            const { sessionToken, expires } = await createDevSession();
            (await cookies()).set(DEV_SESSION_COOKIE.name, sessionToken, {
              ...DEV_SESSION_COOKIE.options,
              expires,
            });
            redirect("/play");
          }}
        >
          <button
            type="submit"
            className="rounded-md border-2 border-dashed border-border px-lg py-sm text-sm text-muted"
          >
            Yerel geliştirici girişi (yalnızca localhost)
          </button>
        </form>
      ) : null}

      <Link href="/" className="text-sm underline">
        Ana sayfaya dön
      </Link>
    </main>
  );
}
