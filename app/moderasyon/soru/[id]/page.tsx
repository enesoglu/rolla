import { notFound } from "next/navigation";

import { getQuestionDetail } from "../../../../lib/moderation-question";
import { parseRowId } from "../../../../lib/moderation-types";
import { denyUnlessModerator } from "../../deny-unless-moderator";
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
  const denied = await denyUnlessModerator();
  if (denied) return denied;

  const questionId = parseRowId((await params).id);
  if (questionId === null) notFound();

  const detail = await getQuestionDetail(questionId);
  if (!detail) notFound();

  return (
    <main className="mx-auto flex max-w-text flex-col gap-lg p-lg">
      <QuestionDetailView detail={detail} />
    </main>
  );
}
