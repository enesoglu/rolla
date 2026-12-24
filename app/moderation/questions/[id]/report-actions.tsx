"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { DetailRejectedAnswer } from "../../../../lib/moderation-question";
import { createResolveFlow, type ResolveFlowState } from "../../../../lib/resolve-flow";
import { submitResolve } from "../../../../lib/submit-resolve";
import { ReportActionsView } from "./report-actions-view";
import type { Locale } from "../../../../lib/texts";

/**
 * The actions for one pending report. The component only holds the flow's state
 * for React and reloads the page when the server has answered; what is sent, and
 * when, is decided by the flow (lib/resolve-flow.ts) and drawn by the view.
 *
 * `pendingCount` is how many pending reports the question has: pulling the
 * question closes all of them, the moderator is asked to confirm that number,
 * and it is sent with the request so the server can refuse if it has changed.
 */
export function ReportActions({
  reportId,
  question,
  pendingCount,
  typedAnswer,
  rejectedAnswers,
}: {
  reportId: number;
  question: { locale: Locale; letter: string; clue: string };
  pendingCount: number;
  /** What the reporting player typed; null when the report carries none. */
  typedAnswer: string | null;
  rejectedAnswers: DetailRejectedAnswer[];
}) {
  const router = useRouter();
  const [state, setState] = useState<ResolveFlowState>({
    busy: false,
    confirming: null,
    lastResult: null,
  });
  const [flow] = useState(() =>
    createResolveFlow(
      {
        submit: (action, body) => submitResolve(reportId, action, body),
        // Whatever the server answered, it now knows better than this page does.
        onAnswered: (result) => {
          if (result.ok) router.refresh();
        },
      },
      setState,
    ),
  );

  return (
    <ReportActionsView
      state={state}
      flow={flow}
      question={question}
      pendingCount={pendingCount}
      typedAnswer={typedAnswer}
      rejectedAnswers={rejectedAnswers}
    />
  );
}
