import { notFound } from "next/navigation";

import { getQuestionDetail } from "../../../../lib/moderation-question";
import { parseRowId } from "../../../../lib/moderation-types";
import { gateModeratorPage } from "../../deny-unless-moderator";
import { ModerationNav } from "../../moderation-nav";
import { QuestionDetailView } from "./question-detail";

/**
 * One question, everything a moderator needs to judge it. Runs the same role
 * check as the queue page, first: a layout check would not cover this page.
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
    <main className="mx-auto flex max-w-text flex-col gap-lg p-lg">
      {ModerationNav({ isAdmin: gate.role === "admin" })}
      <QuestionDetailView detail={detail} />
    </main>
  );
}
