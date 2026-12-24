import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { signIn } from "../../auth";
import { createDevSession, DEV_SESSION_COOKIE, isDevLoginEnabled } from "../../lib/dev-login";
import { localePath, parseLocale, type Locale } from "../../lib/texts";
import { getViewer } from "../../lib/viewer";
import { buildSignInScreenProps, SignInScreen } from "./sign-in-screen";

const SIGN_IN_LOCALE_COOKIE = "rolla-sign-in-locale";

async function signInWithGoogle(rawLocale: Locale, selectAccount: boolean) {
  "use server";
  const locale = parseLocale(rawLocale);
  // Auth.js sends failures to the fixed login page without the play URL's locale.
  (await cookies()).set(SIGN_IN_LOCALE_COOKIE, locale, {
    path: "/login",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 15 * 60,
  });
  await signIn(
    "google",
    { redirectTo: localePath("/play", locale) },
    selectAccount ? { prompt: "select_account" } : undefined,
  );
}

async function signInAsDeveloper(rawLocale: Locale) {
  "use server";
  const { sessionToken, expires } = await createDevSession();
  (await cookies()).set(DEV_SESSION_COOKIE.name, sessionToken, {
    ...DEV_SESSION_COOKIE.options,
    expires,
  });
  redirect(localePath("/play", parseLocale(rawLocale)));
}

/**
 * Sign-in page. Google is the only provider. When sign-in is refused (e.g., an
 * account with no email), Auth.js returns here with `?error=AccessDenied` —
 * show that clearly rather than swallowing it silently.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; lang?: string | string[] }>;
}) {
  const { error, lang } = await searchParams;
  if (typeof error === "string" && lang === undefined &&
      parseLocale((await cookies()).get(SIGN_IN_LOCALE_COOKIE)?.value) === "en") {
    redirect(`/login?${new URLSearchParams({ error, lang: "en" })}`);
  }
  const locale = parseLocale(lang);
  const { session, mode } = await getViewer();
  if (session?.user) {
    redirect(localePath("/play", locale));
  }

  return (
    <SignInScreen
      {...buildSignInScreenProps({
        error,
        devLoginEnabled: isDevLoginEnabled(),
        guestCanPlay: mode.mode === "open",
        locale,
        signInWithGoogle: signInWithGoogle.bind(null, locale, false),
        signInWithAnotherAccount: signInWithGoogle.bind(null, locale, true),
        signInAsDeveloper: signInAsDeveloper.bind(null, locale),
      })}
    />
  );
}
