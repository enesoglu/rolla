import type { Ref } from "react";

import { normalizeAnswer } from "../../../../db/normalize";
import type { DetailRejectedAnswer, DetailReport } from "../../../../lib/moderation-question";
import type { Confirmation } from "../../../../lib/resolve-flow";
import type { Locale } from "../../../../lib/texts";
import {
  DANGER_OUTLINE_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "../../../ui-classes";
import { ConfirmDialog } from "../../confirm-dialog";
import { addAnswerConfirmation, pullConfirmation } from "../../confirmations";
import { AlertIcon, CheckIcon } from "../../icons";
import { renderReportItem } from "../../report-item";
import { resolveMessage } from "../../resolve-messages";
import {
  askButtonId,
  CONFIRM_CANCEL_ID,
  resultId,
  type ActionPlace,
  type ReportsFlow,
  type ReportsState,
} from "./reports-flow";

/** A typed or rejected answer can be one long word: the button shrinks and wraps it. */
const ANSWER_BUTTON_CLASS =
  "min-w-0 max-w-full [overflow-wrap:anywhere] h-auto min-h-[52px] w-full py-2.5 text-[16px] sm:w-auto";
const ACTION_BUTTON_CLASS = "h-[52px] w-full text-[16px] sm:w-auto";

export type QuestionReportsProps = {
  /** The reported question, named in the confirmation. */
  question: { locale: Locale; letter: string; clue: string };
  /** Every status, newest first. */
  reports: readonly DetailReport[];
  rejectedAnswers: readonly DetailRejectedAnswer[];
};

export type QuestionReportsViewProps = QuestionReportsProps & {
  state: ReportsState;
  flow: ReportsFlow;
};

/**
 * The reports of one question. One pending report is open at a time, with the
 * buttons that resolve it; pulling the question closes all of them, so those
 * buttons stand once, below the list. Hook-free on purpose: it can be called as
 * a plain function and its element tree walked in tests without a DOM. All state
 * and every request live in the flow.
 *
 * `aria-disabled` only mirrors the flow's own lock — native `disabled` would
 * swallow mousedown.
 */
export function QuestionReportsView({
  reports,
  rejectedAnswers,
  state,
  flow,
}: Omit<QuestionReportsViewProps, "question">) {
  const pending = reports.filter((report) => report.status === "pending");

  const pullButton = (target: "quarantined" | "retired", label: string, className: string) => {
    const confirmation: Confirmation = { kind: "pull", target, closeCount: pending.length };
    return (
      <button
        type="button"
        id={askButtonId("question", confirmation)}
        aria-disabled={state.busy}
        onClick={() => flow.ask(pending[0].reportId, confirmation)}
        className={`${className} ${ACTION_BUTTON_CLASS}`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {reports.length === 0 ? (
        <p className="border-t border-line py-5 text-[15px] text-quiet">Bu soruya şikâyet yok.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {reports.map((report) => {
            const open = report.reportId === state.openReportId;
            return renderReportItem(report, {
              toggle:
                report.status === "pending"
                  ? { open, onClick: () => flow.toggle(report.reportId) }
                  : undefined,
              actions:
                report.status === "pending" && open
                  ? renderReportActions(report, rejectedAnswers, state, flow)
                  : null,
              result: renderResult(state, report.reportId),
            });
          })}
        </ul>
      )}

      {pending.length > 0 ? (
        <div className="flex flex-col gap-3.5">
          <p className="text-[15px] leading-[1.4] text-quiet">
            Soruyu çekmek, bu sorunun bekleyen {pending.length} şikâyetinin hepsini sonuçlandırır.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {pullButton("quarantined", "Soruyu karantinaya al", SECONDARY_BUTTON_CLASS)}
            {pullButton("retired", "Soruyu emekli et", DANGER_OUTLINE_BUTTON_CLASS)}
          </div>
        </div>
      ) : null}

      {renderResult(state, "question")}
    </div>
  );
}

/** The buttons that resolve one pending report. */
function renderReportActions(
  report: DetailReport,
  rejectedAnswers: readonly DetailRejectedAnswer[],
  state: ReportsState,
  flow: ReportsFlow,
) {
  const { reportId, userTypedAnswer: typed } = report;
  const answers: { label: string; confirmation: Confirmation }[] = [];

  if (typed !== null) {
    answers.push({
      label: `“${typed}” (oyuncunun yazdığı)`,
      // The server stores the trimmed text; this is what it will store.
      confirmation: { kind: "add-answer", source: { source: "typed" }, text: typed.trim() },
    });
  }
  for (const { normalizedAnswer, displayText, count } of rejectedAnswers) {
    // The same answer as the typed one: adding either would accept both.
    if (typed !== null && normalizeAnswer(typed) === normalizedAnswer) continue;
    answers.push({
      label: `“${displayText}” (${count} kez reddedildi)`,
      confirmation: {
        kind: "add-answer",
        source: { source: "rejected", normalizedAnswer },
        text: displayText,
      },
    });
  }

  return (
    <div className="flex flex-col gap-6 pb-2 pt-3">
      {answers.length > 0 ? (
        <div className="flex flex-col gap-3">
          <span className="text-[14px] text-quiet">Cevap olarak ekle ve şikâyeti sonuçlandır:</span>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {answers.map(({ label, confirmation }, index) => {
              const id = askButtonId(reportId, confirmation);
              return (
                <button
                  key={id}
                  id={id}
                  type="button"
                  aria-disabled={state.busy}
                  onClick={() => flow.ask(reportId, confirmation)}
                  className={`${index === 0 ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} ${ANSWER_BUTTON_CLASS}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex">
        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() => void flow.reject(reportId)}
          className={`${SECONDARY_BUTTON_CLASS} ${ACTION_BUTTON_CLASS} sm:min-w-[130px]`}
        >
          Reddet
        </button>
      </div>
    </div>
  );
}

/** How the last action ended, at the place it was started from. */
function renderResult(state: ReportsState, place: ActionPlace) {
  if (state.lastResult === null || state.place !== place) return null;
  const message = resolveMessage(state.lastResult);

  return (
    <p
      role="status"
      id={resultId(place)}
      tabIndex={-1}
      className={`flex items-start gap-2 py-2 text-[15px] font-medium leading-[1.4] outline-none ${
        message.kind === "error" ? "text-error" : "text-ink"
      }`}
    >
      {message.kind === "error" ? <AlertIcon /> : message.kind === "done" ? <CheckIcon /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{message.text}</span>
    </p>
  );
}

const PULL_TITLES = {
  quarantined: "Soruyu karantinaya al",
  retired: "Soruyu emekli et",
} as const;

/** The dialog that asks before an answer is added or the question is pulled; null when nothing is asked. */
export function ReportConfirmation({
  question,
  state,
  flow,
  dialogRef,
}: Pick<QuestionReportsViewProps, "question" | "state" | "flow"> & {
  dialogRef?: Ref<HTMLDivElement>;
}) {
  const { confirming } = state;
  if (confirming === null) return null;

  return ConfirmDialog({
    title: confirming.kind === "pull" ? PULL_TITLES[confirming.target] : "Cevap olarak ekle",
    confirmLabel: "Onayla",
    busy: state.busy,
    onConfirm: () => void flow.confirm(),
    onCancel: () => flow.cancel(),
    dialogRef,
    cancelId: CONFIRM_CANCEL_ID,
    children:
      confirming.kind === "pull" ? (
        <p className="[overflow-wrap:anywhere]">
          {pullConfirmation({
            ...question,
            target: confirming.target,
            closeCount: confirming.closeCount,
          })}
        </p>
      ) : (
        <>
          <p>{addAnswerConfirmation()}</p>
          {/* Whitespace is kept as it will be stored: nothing is collapsed or trimmed for show. */}
          <code className="whitespace-pre-wrap font-sans text-[17px] font-bold text-ink [overflow-wrap:anywhere]">
            {confirming.text}
          </code>
        </>
      ),
  });
}
