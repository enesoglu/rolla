"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { submitResolve } from "../../../../lib/submit-resolve";
import { useConfirmDialog } from "../../confirm-dialog";
import {
  QuestionReportsView,
  ReportConfirmation,
  type QuestionReportsProps,
} from "./question-reports-view";
import { createReportsFlow, initialReportsState, reportsFocusTarget } from "./reports-flow";

/**
 * The reports of one question with their actions. The component only holds the
 * flow's state for React, moves focus and reloads the page when the server has
 * answered; what is sent, and when, is decided by the flow (reports-flow.ts).
 */
export function QuestionReports(props: QuestionReportsProps) {
  const router = useRouter();
  const [state, setState] = useState(() => initialReportsState(props.reports));
  const [flow] = useState(() =>
    createReportsFlow(
      {
        submit: submitResolve,
        // Whatever the server answered, it now knows better than this page does.
        onAnswered: (result) => {
          if (result.ok) router.refresh();
        },
      },
      state,
      setState,
    ),
  );

  const asking = state.confirming !== null;
  const dialogRef = useConfirmDialog(asking, flow.cancel);

  // The dialog is drawn outside the page (a portal), so the whole page can be inert under it.
  useEffect(() => {
    const page = document.querySelector<HTMLElement>("[data-dialog-background]");
    if (!asking || !page) return;
    page.inert = true;
    return () => {
      page.inert = false;
    };
  }, [asking]);

  // After the effect above: the button that gets focus back must not be inert any more.
  const previous = useRef(state);
  useEffect(() => {
    const id = reportsFocusTarget(previous.current, state);
    previous.current = state;
    if (id) document.getElementById(id)?.focus();
  }, [state]);

  return (
    <>
      {QuestionReportsView({ ...props, state, flow })}
      {asking
        ? createPortal(
            ReportConfirmation({ question: props.question, state, flow, dialogRef }),
            document.body,
          )
        : null}
    </>
  );
}
