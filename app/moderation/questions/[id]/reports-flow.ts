/**
 * The reports of one question: which report is open, and the resolve flow
 * (lib/resolve-flow.ts) that all of them share. The state belongs to the list
 * and not to a row, because a resolved report loses its buttons as soon as the
 * page is refreshed, and the answer to the request must outlive them.
 *
 * Every action still names one report: the server resolves reports one by one,
 * and pulling the question starts from a report too.
 */
import type { DetailReport } from "../../../../lib/moderation-question";
import {
  createResolveFlow,
  type Confirmation,
  type ResolveFlowState,
} from "../../../../lib/resolve-flow";
import type { ResolveAction, SubmitResolveResult } from "../../../../lib/submit-resolve";

/** Where the buttons of an action are, and so where its answer is shown. */
export type ActionPlace = number | "question";

export type ReportsState = ResolveFlowState & {
  /** At most one report is open. */
  openReportId: number | null;
  /** The place of the last action; null before any. */
  place: ActionPlace | null;
};

export type ReportsFlow = {
  /** Opens a report and closes the one that was open; an open report is closed. */
  toggle(reportId: number): void;
  /** Sends at once. */
  reject(reportId: number): Promise<void>;
  /** Sends nothing until `confirm`. */
  ask(reportId: number, confirmation: Confirmation): void;
  confirm(): Promise<void>;
  cancel(): void;
};

export function initialReportsState(reports: readonly Pick<DetailReport, "reportId" | "status">[]): ReportsState {
  return {
    busy: false,
    confirming: null,
    lastResult: null,
    openReportId: reports.find((report) => report.status === "pending")?.reportId ?? null,
    place: null,
  };
}

export function createReportsFlow(
  actions: {
    submit: (reportId: number, action: ResolveAction, body: unknown) => Promise<SubmitResolveResult>;
    onAnswered?: (result: SubmitResolveResult) => void;
  },
  initial: ReportsState,
  onStateChange?: (state: ReportsState) => void,
): ReportsFlow {
  let { openReportId, place } = initial;
  let target: number | null = null;

  const resolve = createResolveFlow(
    {
      submit: async (action, body) => {
        if (target === null) throw new Error("No report to resolve.");
        return actions.submit(target, action, body);
      },
      onAnswered: actions.onAnswered,
    },
    () => publish(),
  );
  const publish = () => onStateChange?.({ ...resolve.state, openReportId, place });

  return {
    toggle(reportId) {
      openReportId = openReportId === reportId ? null : reportId;
      publish();
    },

    async reject(reportId) {
      // The target must not change under a request that is in flight.
      if (resolve.state.busy) return;
      target = reportId;
      place = reportId;
      await resolve.run("reject");
    },

    ask(reportId, confirmation) {
      if (resolve.state.busy) return;
      target = reportId;
      place = confirmation.kind === "pull" ? "question" : reportId;
      resolve.ask(confirmation);
    },

    confirm: () => resolve.confirm(),
    cancel: () => resolve.cancel(),
  };
}

export const CONFIRM_CANCEL_ID = "confirm-cancel";

/** The id of the button that asks for a confirmation. */
export function askButtonId(place: ActionPlace, confirmation: Confirmation): string {
  if (confirmation.kind === "pull") return `question-${confirmation.target}`;
  const { source } = confirmation;
  return `report-${place}-${source.source === "typed" ? "typed" : `rejected-${source.normalizedAnswer}`}`;
}

/** The id of the text that says how an action ended. */
export const resultId = (place: ActionPlace) => `result-${place}`;

/**
 * The id of the element that takes focus after the state moved from `prev` to
 * `next`; null when focus stays. The dialog opens on "Vazgeç", closing it goes
 * back to the button that opened it, and an answer takes focus because the
 * button it came from may be gone after the refresh.
 */
export function reportsFocusTarget(prev: ReportsState, next: ReportsState): string | null {
  if (next.place === null) return null;
  if (next.lastResult && next.lastResult !== prev.lastResult) return resultId(next.place);
  if (next.confirming && !prev.confirming) return CONFIRM_CANCEL_ID;
  if (prev.confirming && !next.confirming) return askButtonId(next.place, prev.confirming);
  return null;
}
