import { TRIAGE_THRESHOLDS } from "../../lib/moderation-thresholds";
import { getPendingQueue } from "../../lib/moderation-queue";
import { getSuspiciousQuestions } from "../../lib/moderation-triage";
import { parseReportType } from "../../lib/moderation-types";
import { gateModeratorPage } from "./deny-unless-moderator";
import { ModerationHeader } from "./moderation-nav";
import { QueueSection } from "./queue-section";
import { TriageSection } from "./triage-section";

/**
 * Moderation panel. The role check runs here, on
 * the server, before anything else — the page is not reachable by hiding a
 * link. Every page under /moderation repeats the check itself (see
 * deny-unless-moderator.tsx).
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
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      {ModerationHeader({ active: "reports", isAdmin: gate.role === "admin" })}

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-12 px-5 pb-16 pt-2 sm:px-8 lg:gap-14 lg:px-16 lg:pt-4">
        <QueueSection groups={groups} activeType={type} />
        <TriageSection rows={suspicious} thresholds={TRIAGE_THRESHOLDS} />
      </main>
    </div>
  );
}
