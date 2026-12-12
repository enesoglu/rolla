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

describe("createReportManager — gönderim kilidi, hata ve oyun sıfırlama", () => {
  it("gönderim sürerken ikinci gönderimi ve vazgeçi yok sayar; başarısız sonuçta hata durumuna geçer", async () => {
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

    // Gönderim başlar; çift tıklama ve gönderim sırasında Vazgeç yok sayılır
    h.manager.handlers.onSend(ITEM);
    h.manager.handlers.onSend(ITEM);
    h.manager.handlers.onCancel(ITEM.questionId);

    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(h.state[ITEM.questionId]).toMatchObject({
      open: true,
      sending: true,
      failed: false,
    });

    // Başarısız sonuç (ör. ağ hatası -> postReport network failure döner)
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

    // Tekrar deneme başarılı olur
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

  it("429 ile reddedilirse satır beklenecek saniyeyi taşır; başarılı tekrar temizler", async () => {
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

  it("reset'ten sonra eski isteğin geç gelen yanıtı satırları değiştirmez", async () => {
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

    // "Yeniden oyna": clearGameState hem manager'ı sıfırlar hem satırları boşaltır
    h.manager.reset();
    h.clearReports();

    // Eski oyunun şikâyet isteği sonradan tamamlanır
    resolveOldReport({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(h.state).toEqual({});
  });
});
