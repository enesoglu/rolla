/**
 * Per-row report flow on the results screen: manages each row's form in one
 * place, keeps one in-flight request per row, and via `reset` avoids mixing
 * late responses from an old game into a new game.
 */
import type { ReportType } from "../../lib/moderation-types";
import { createSingleFlight, type SingleFlight } from "../../lib/single-flight";
import {
  INITIAL_ROW_REPORT_STATE,
  postReport,
  type ReportSendResult,
  type RowReportState,
} from "./report-controls";
import type { ReportHandlers } from "./results-screen";

export type ReportManager = {
  handlers: ReportHandlers;
  reset: () => void;
};

export function createReportManager(options: {
  getSessionId: () => number | null;
  getReports: () => Record<number, RowReportState>;
  updateReports: (
    updater: (prev: Record<number, RowReportState>) => Record<number, RowReportState>,
  ) => void;
  send?: (input: {
    sessionId: number;
    questionId: number;
    type: ReportType;
    note: string;
  }) => Promise<ReportSendResult>;
}): ReportManager {
  const send = options.send ?? postReport;
  const flights = new Map<number, SingleFlight>();
  let generation = 0;

  function patchRow(questionId: number, patch: Partial<RowReportState>) {
    options.updateReports((prev) => {
      const current = prev[questionId] ?? INITIAL_ROW_REPORT_STATE;
      return { ...prev, [questionId]: { ...current, ...patch } };
    });
  }

  function flightFor(questionId: number): SingleFlight {
    let flight = flights.get(questionId);
    if (!flight) {
      flight = createSingleFlight();
      flights.set(questionId, flight);
    }
    return flight;
  }

  const handlers: ReportHandlers = {
    onOpen(questionId) {
      const reports = options.getReports();
      if (reports[questionId]?.done || Object.values(reports).some((report) => report.sending)) return;
      // Close any other open report panel so only one panel/sheet is shown at once.
      options.updateReports((prev) => {
        const next: Record<number, RowReportState> = {};
        for (const [id, state] of Object.entries(prev)) {
          const numId = Number(id);
          next[numId] =
            numId !== questionId && state.open
              ? { ...state, open: false, failed: false }
              : state;
        }
        const target = prev[questionId] ?? INITIAL_ROW_REPORT_STATE;
        next[questionId] = { ...target, open: true, failed: false };
        return next;
      });
    },
    onCancel(questionId) {
      const current = options.getReports()[questionId] ?? INITIAL_ROW_REPORT_STATE;
      if (current.sending) return;
      patchRow(questionId, { open: false, failed: false });
    },
    onTypeChange(questionId, type: ReportType) {
      const current = options.getReports()[questionId] ?? INITIAL_ROW_REPORT_STATE;
      if (current.sending) return;
      patchRow(questionId, { type, failed: false });
    },
    onNoteChange(questionId, note: string) {
      const current = options.getReports()[questionId] ?? INITIAL_ROW_REPORT_STATE;
      if (current.sending) return;
      patchRow(questionId, { note });
    },
    onSend(item) {
      const sessionId = options.getSessionId();
      const current = options.getReports()[item.questionId] ?? INITIAL_ROW_REPORT_STATE;
      if (!sessionId || !current.open || !current.type || current.sending || current.done) return;

      const chosenType = current.type;
      const currentNote = current.note;
      const gen = generation;

      void flightFor(item.questionId).run(async () => {
        patchRow(item.questionId, {
          sending: true,
          failed: false,
          retryAfterSeconds: null,
        });
        const result = await send({
          sessionId,
          questionId: item.questionId,
          type: chosenType,
          note: currentNote,
        });
        if (gen !== generation) return;
        if (result.ok) {
          patchRow(item.questionId, {
            sending: false,
            failed: false,
            retryAfterSeconds: null,
            done: true,
            open: false,
          });
        } else {
          patchRow(item.questionId, {
            sending: false,
            failed: true,
            retryAfterSeconds: result.retryAfterSeconds ?? null,
          });
        }
      });
    },
  };

  return {
    handlers,
    reset() {
      generation += 1;
      flights.clear();
    },
  };
}
