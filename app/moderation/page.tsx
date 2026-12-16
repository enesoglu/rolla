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
 * /moderation repeats the check itself (see deny-unless-moderator.tsx).
 */
export default async function ModerationPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string | string[] }>;
}) {
  const gate = await gateModeratorPage();
  if (!gate.allowed) return gate.denied;

  const type = parseReportType((await searchParams).type);
  const [groups, suspicious] = await Promise.all([
    getPendingQueue({ type: type ?? undefined }),
    getSuspiciousQuestions(),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col items-start gap-lg px-md py-lg sm:p-lg">
      {ModerationNav({ active: "reports", isAdmin: gate.role === "admin" })}
      <h1 className="text-3xl leading-tight">Moderasyon</h1>
      <div className="grid w-full grid-cols-1 gap-xl lg:grid-cols-2">
        <QueueSection groups={groups} activeType={type} />
        <TriageSection rows={suspicious} thresholds={TRIAGE_THRESHOLDS} />
      </div>
    </main>
  );
}
