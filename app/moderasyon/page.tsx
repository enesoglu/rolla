import { redirect } from "next/navigation";

import { auth } from "../../auth";
import { checkModerationAccess } from "../../lib/moderation-access";

/**
 * Moderation panel. The role check runs here, on the server, before anything
 * else — the page is not reachable by hiding a link. Every page under
 * /moderasyon repeats the check itself: layouts are not re-run on client
 * navigation, so a check placed in one would not protect the pages below it.
 */
export default async function ModerasyonPage() {
  const access = checkModerationAccess(await auth());
  if (access.kind !== "allowed") {
    redirect("/giris");
  }

  return (
    <main className="mx-auto flex max-w-text flex-col gap-md p-lg">
      <h1 className="text-2xl font-bold">Moderasyon</h1>
    </main>
  );
}
