import { describe, expect, it, vi } from "vitest";

import type { AnswerKeyItem } from "../../lib/session";
import {
  INITIAL_ROW_REPORT_STATE,
  postReport,
  type ReportSendResult,
  type RowReportState,
} from "./report-controls";
import { createReportManager } from "./report-manager";

const ITEM: AnswerKeyItem = {
  letter: "a",
  questionId: 1,
  clue: "İlk harf ipucu",
  outcome: "wrong",
  submittedAnswer: "elma",
  correctAnswer: "armut",
};

function createManagerHarness(options: { send?: typeof postReport } = {}) {
  let sessionId: number | null = 10;
  let reports: Record<number, RowReportState> = {};

  const updateReports = (
    updater:
      | Record<number, RowReportState>
      | ((prev: Record<number, RowReportState>) => Record<number, RowReportState>),
  ) => {
    reports = typeof updater === "function" ? updater(reports) : updater;
  };

  const manager = createReportManager({
    getSessionId: () => sessionId,
    getReports: () => reports,
    updateReports,
    send: options.send,
  });

  return {
    manager,
    setSessionId(next: number | null) {
      sessionId = next;
    },
    clearReports() {
      reports = {};
    },
    get state() {
      return reports;
    },
  };
}

describe("createReportManager — submit lock, errors and game reset", () => {
  it("ignores duplicate submit and cancel while sending; enters failed state on error", async () => {
    let resolveSend!: (result: ReportSendResult) => void;
    const sendReport = vi.fn(
      () =>
        new Promise<ReportSendResult>((resolve) => {
          resolveSend = resolve;
        }),
    );

    const h = createManagerHarness({ send: sendReport });

    h.manager.handlers.onOpen(ITEM.questionId);
    h.manager.handlers.onTypeChange(ITEM.questionId, "bad_clue");
    h.manager.handlers.onNoteChange(ITEM.questionId, "ipucu eksik");

    // Sending starts; double click and Cancel during send are ignored
    h.manager.handlers.onSend(ITEM);
    h.manager.handlers.onSend(ITEM);
    h.manager.handlers.onCancel(ITEM.questionId);
    h.manager.handlers.onOpen(ITEM.questionId + 1);

    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(h.state[ITEM.questionId + 1]).toBeUndefined();
    expect(h.state[ITEM.questionId]).toMatchObject({
      open: true,
      sending: true,
      failed: false,
    });

    // Failed result (e.g., network error -> postReport returns network failure)
    resolveSend({ ok: false, reason: "network" });
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state[ITEM.questionId]).toMatchObject({
      open: true,
      sending: false,
      failed: true,
      retryAfterSeconds: null,
      done: false,
    });

    // Retry succeeds
    sendReport.mockImplementationOnce(async (): Promise<ReportSendResult> => ({ ok: true }));
    h.manager.handlers.onSend(ITEM);
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state[ITEM.questionId]).toEqual({
      ...INITIAL_ROW_REPORT_STATE,
      type: "bad_clue",
      note: "ipucu eksik",
      done: true,
      open: false,
    });
  });

  it("carries wait seconds on 429 and clears them on successful retry", async () => {
    let resolveSend!: (result: ReportSendResult) => void;
    const sendReport = vi.fn(
      () =>
        new Promise<ReportSendResult>((resolve) => {
          resolveSend = resolve;
        }),
    );

    const h = createManagerHarness({ send: sendReport });

    h.manager.handlers.onOpen(ITEM.questionId);
    h.manager.handlers.onTypeChange(ITEM.questionId, "bad_clue");
    h.manager.handlers.onSend(ITEM);

    resolveSend({ ok: false, reason: "http", status: 429, retryAfterSeconds: 30 });
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state[ITEM.questionId]).toMatchObject({
      open: true,
      sending: false,
      failed: true,
      retryAfterSeconds: 30,
    });

    sendReport.mockImplementationOnce(async (): Promise<ReportSendResult> => ({ ok: true }));
    h.manager.handlers.onSend(ITEM);
    await Promise.resolve();
    await Promise.resolve();

    expect(h.state[ITEM.questionId]).toMatchObject({
      failed: false,
      retryAfterSeconds: null,
      done: true,
      open: false,
    });
  });

  it("late response from an old request after reset does not mutate rows", async () => {
    let resolveOldReport!: (result: ReportSendResult) => void;
    const sendReport = vi.fn(
      () =>
        new Promise<ReportSendResult>((resolve) => {
          resolveOldReport = resolve;
        }),
    );

    const h = createManagerHarness({ send: sendReport });

    h.manager.handlers.onOpen(ITEM.questionId);
    h.manager.handlers.onTypeChange(ITEM.questionId, "wrong_answer");
    h.manager.handlers.onSend(ITEM);

    // "Play again": clearGameState resets the manager and clears rows
    h.manager.reset();
    h.clearReports();

    // Old game's report request completes later
    resolveOldReport({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(h.state).toEqual({});
  });
});
