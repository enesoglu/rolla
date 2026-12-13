import { TRIAGE_THRESHOLDS } from "../../lib/moderation-thresholds";
import { getPendingQueue } from "../../lib/moderation-queue";
import { getSuspiciousQuestions } from "../../lib/moderation-triage";
import { parseReportType } from "../../lib/moderation-types";
import { gateModeratorPage } from "./deny-unless-moderator";
import { ModerationNav } from "./moderation-nav";
import { QueueSection } from "./queue-section";
import { TriageSection } from "./triage-section";

/**
 * Moderation panel. The role check runs here, on the server, before anything
 * else — the page is not reachable by hiding a link. Every page under
 * /moderasyon repeats the check itself (see deny-unless-moderator.tsx).
 */
export default async function ModerasyonPage({
  searchParams,
}: {
  searchParams: Promise<{ tur?: string | string[] }>;
}) {
  const gate = await gateModeratorPage();
  if (!gate.allowed) return gate.denied;

  const type = parseReportType((await searchParams).tur);
  const [groups, suspicious] = await Promise.all([
    getPendingQueue({ type: type ?? undefined }),
    getSuspiciousQuestions(),
  ]);

  return (
    <main className="mx-auto flex max-w-text flex-col gap-lg p-lg">
      {ModerationNav({ active: "reports", isAdmin: gate.role === "admin" })}
      <h1 className="text-2xl font-bold">Moderasyon</h1>
      <QueueSection groups={groups} activeType={type} />
      <TriageSection rows={suspicious} thresholds={TRIAGE_THRESHOLDS} />
    </main>
  );
}
