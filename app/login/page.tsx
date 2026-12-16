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
 * Sign-in page. Google is the only provider. When sign-in is refused (e.g., an
 * account with no email), Auth.js returns here with `?error=AccessDenied` —
 * show that clearly rather than swallowing it silently.
 */
export default async function SignInPage({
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
