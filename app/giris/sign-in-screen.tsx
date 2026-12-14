import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { Wordmark } from "../wordmark";

export type SignInScreenProps = {
  notInvited: boolean;
  googleSignInAction: () => Promise<void>;
  devSignInAction?: (() => Promise<void>) | null;
};

export function buildSignInScreenProps(input: {
  error?: string;
  devLoginEnabled: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithAnotherAccount: () => Promise<void>;
  signInAsDeveloper: () => Promise<void>;
}): SignInScreenProps {
  const notInvited = input.error === "AccessDenied";
  return {
    notInvited,
    googleSignInAction: notInvited
      ? input.signInWithAnotherAccount
      : input.signInWithGoogle,
    devSignInAction: input.devLoginEnabled ? input.signInAsDeveloper : null,
  };
}

/**
 * Giriş ve "Bu hesap davetli değil" ekranı. Hook içermez; düz fonksiyon olarak
 * çağrılabilir. Yerel geliştirici girişi yalnızca üst sayfa dev koşullarını
 * doğrulayıp `devSignInAction` verdiğinde, gerçek butondan belirgin biçimde
 * ayrı olarak çizilir.
 */
export function SignInScreen({
  notInvited,
  googleSignInAction,
  devSignInAction = null,
}: SignInScreenProps) {
  const heading = notInvited ? "Bu hesap davetli değil" : "26 harf, 5 dakika";
  const body = notInvited
    ? "Davetin başka bir Google hesabına gelmiş olabilir. O hesapla yeniden dene."
    : "rolla şimdilik davetlilere açık. Davet edilen hesabınla giriş yap.";
  const actionLabel = notInvited ? "Başka hesapla giriş yap" : "Google ile giriş yap";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
        <Wordmark />

        <h2 className="text-3xl leading-tight sm:text-4xl">{heading}</h2>

        <p className="text-base leading-relaxed text-foreground">{body}</p>

        <form action={googleSignInAction} className="pt-xs">
          <button
            type="submit"
            className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
          >
            {actionLabel}
          </button>
        </form>

        <a
          href="/privacy-policy"
          className={`inline-flex items-center text-sm text-muted hover:underline ${TOUCH_TARGET_CLASS}`}
        >
          Gizlilik politikası
        </a>
      </div>

      {devSignInAction ? (
        <div className="mt-auto w-full border-t border-dashed border-border pt-md">
          <form action={devSignInAction}>
            <button
              type="submit"
              className={`inline-flex cursor-pointer items-center justify-center rounded-plate border-2 border-dashed border-border px-md py-sm text-left text-sm text-muted ${TOUCH_TARGET_CLASS}`}
            >
              Yerel geliştirici girişi (yalnızca localhost)
            </button>
          </form>
        </div>
      ) : null}
    </main>
  );
}
