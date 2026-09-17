import Link from "next/link";

import { auth, signOut } from "../auth";

export default async function HomePage() {
  const session = await auth();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-md p-lg">
      <h1 className="text-2xl font-bold">rolla</h1>

      {session?.user ? (
        <>
          <Link
            href="/play"
            className="rounded-md bg-accent px-lg py-sm text-accent-foreground"
          >
            Oyna
          </Link>

          <p className="text-sm text-muted">{session.user.email}</p>

          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button type="submit" className="text-sm underline">
              Çıkış yap
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="max-w-text text-center text-sm text-muted">
            rolla şimdilik davetlilere açık.
          </p>
          <Link
            href="/giris"
            className="rounded-md bg-accent px-lg py-sm text-accent-foreground"
          >
            Giriş yap
          </Link>
        </>
      )}
    </main>
  );
}
