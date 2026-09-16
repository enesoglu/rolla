import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-md p-lg">
      <h1 className="text-2xl font-bold">rolla</h1>
      <Link
        href="/play"
        className="rounded-md bg-accent px-lg py-sm text-accent-foreground"
      >
        Oyna
      </Link>
    </main>
  );
}
