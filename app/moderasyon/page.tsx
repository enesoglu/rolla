import { getPendingQueue } from "../../lib/moderation-queue";
import { denyUnlessModerator } from "./deny-unless-moderator";
import { QueueSection } from "./queue-section";

/**
 * Moderation panel. The role check runs here, on the server, before anything
 * else — the page is not reachable by hiding a link. Every page under
 * /moderasyon repeats the check itself (see deny-unless-moderator.tsx).
 */
export default async function ModerasyonPage() {
  const denied = await denyUnlessModerator();
  if (denied) return denied;

  const groups = await getPendingQueue();

  return (
    <main className="mx-auto flex max-w-text flex-col gap-lg p-lg">
      <h1 className="text-2xl font-bold">Moderasyon</h1>
      <QueueSection groups={groups} />
    </main>
  );
}
