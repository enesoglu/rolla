import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { auth, signIn } from "../../auth";
import { createDevSession, DEV_SESSION_COOKIE, isDevLoginEnabled } from "../../lib/dev-login";
import { buildSignInScreenProps, SignInScreen } from "./sign-in-screen";

async function signInWithGoogle() {
  "use server";
  await signIn("google", { redirectTo: "/play" });
}

async function signInWithAnotherGoogleAccount() {
  "use server";
  await signIn("google", { redirectTo: "/play" }, { prompt: "select_account" });
}

async function signInAsDeveloper() {
  "use server";
  const { sessionToken, expires } = await createDevSession();
  (await cookies()).set(DEV_SESSION_COOKIE.name, sessionToken, {
    ...DEV_SESSION_COOKIE.options,
    expires,
  });
  redirect("/play");
}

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
    <SignInScreen
      {...buildSignInScreenProps({
        error,
        devLoginEnabled: isDevLoginEnabled(),
        signInWithGoogle,
        signInWithAnotherAccount: signInWithAnotherGoogleAccount,
        signInAsDeveloper,
      })}
    />
  );
}
