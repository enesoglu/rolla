/**
 * The reports of a question as a moderator sees them, without a DOM: the real
 * view, the real confirmation dialog and the real flow, with `submit` standing
 * in for the network. The state lives in a variable, as React would keep it.
 */
import type { ReactNode } from "react";

import {
  QuestionReportsView,
  ReportConfirmation,
  type QuestionReportsProps,
} from "../../app/moderation/questions/[id]/question-reports-view";
import {
  createReportsFlow,
  initialReportsState,
  type ReportsState,
} from "../../app/moderation/questions/[id]/reports-flow";
import type { DetailReport } from "../../lib/moderation-question";
import type { ResolveAction, SubmitResolveResult } from "../../lib/submit-resolve";
import { buttonLabelled, byTag, findAll, findOne, handler, textOf } from "./element-tree";

export function pendingReport(reportId: number, overrides: Partial<DetailReport> = {}): DetailReport {
  return {
    reportId,
    type: "alt_answer_valid",
    status: "pending",
    note: null,
    userTypedAnswer: null,
    weightAtReport: 0.5,
    createdAt: new Date(Date.UTC(2026, 8, 19, 12, 0)),
    resolvedAt: null,
    ...overrides,
  };
}

export function reportsScreen(
  initial: Partial<QuestionReportsProps> & Pick<QuestionReportsProps, "reports">,
  submit: (reportId: number, action: ResolveAction, body: unknown) => Promise<SubmitResolveResult>,
) {
  let props: QuestionReportsProps = {
    question: { locale: "tr", letter: "i", clue: "Soğuk mevsim" },
    rejectedAnswers: [],
    ...initial,
  };
  let state: ReportsState = initialReportsState(props.reports);
  const flow = createReportsFlow({ submit }, state, (next) => {
    state = next;
  });

  const dialog = (): ReactNode => ReportConfirmation({ question: props.question, state, flow });
  const render = (): ReactNode => [QuestionReportsView({ ...props, state, flow }), dialog()];
  const click = (label: string) => handler(findOne(render(), buttonLabelled(label)), "onClick")();

  return {
    flow,
    render,
    click,
    state: () => state,
    text: () => textOf(render()),
    dialogText: () => textOf(dialog()),
    confirmButtons: () => findAll(render(), buttonLabelled("Onayla")),
    confirm: () => {
      click("Onayla");
      return settled();
    },
    /** The text the add-answer dialog shows on its own. */
    exactText: () => textOf(findOne(dialog(), byTag("code"))),
    /** What router.refresh does: new data from the server, the same client state. */
    refresh: (reports: readonly DetailReport[]) => {
      props = { ...props, reports };
    },
    settled,
  };

  /** Waits for the request in flight, if there is one. */
  async function settled() {
    while (state.busy) await new Promise((resolve) => setTimeout(resolve, 1));
  }
}
