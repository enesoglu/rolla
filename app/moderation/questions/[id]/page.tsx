import { notFound } from "next/navigation";

import { getQuestionDetail } from "../../../../lib/moderation-question";
import { parseRowId } from "../../../../lib/moderation-types";
import { gateModeratorPage } from "../../deny-unless-moderator";
import { ModerationHeader } from "../../moderation-nav";
import { QuestionDetailView } from "./question-detail";

/**
 * One question, everything a moderator needs to judge it.
 * Runs the same role check as the queue page, first: a layout check would not
 * cover this page.
 */
export default async function QuestionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const gate = await gateModeratorPage();
  if (!gate.allowed) return gate.denied;

  const questionId = parseRowId((await params).id);
  if (questionId === null) notFound();

  const detail = await getQuestionDetail(questionId);
  if (!detail) notFound();

  return (
    <div data-dialog-background className="flex min-h-dvh flex-col bg-paper text-ink">
      {ModerationHeader({ isAdmin: gate.role === "admin" })}

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-5 pb-16 pt-2 sm:px-8 lg:px-16 lg:pt-4">
        <QuestionDetailView detail={detail} />
      </main>
    </div>
  );
}
