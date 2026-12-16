import { describe, expect, it } from "vitest";

import { resolveMessage } from "./resolve-messages";

describe("resolveMessage", () => {
  it("confirms a resolved report", () => {
    expect(resolveMessage({ ok: true, response: { status: "resolved" } })).toEqual({
      kind: "done",
      text: "Şikâyet sonuçlandırıldı.",
    });
  });

  it("explains an already-resolved report as a notice, not an error", () => {
    expect(resolveMessage({ ok: true, response: { status: "already_resolved" } })).toEqual({
      kind: "notice",
      text: "Bu şikâyet zaten sonuçlandırılmış.",
    });
  });

  it("says how many reports a pulled question closed", () => {
    expect(
      resolveMessage({
        ok: true,
        response: { status: "resolved", closedReportIds: [4, 5, 6] },
      }),
    ).toEqual({ kind: "done", text: "Soru çekildi. 3 şikâyet sonuçlandırıldı." });
  });

  it("explains that the question was already in the requested status, and that the report stayed open", () => {
    const message = resolveMessage({
      ok: true,
      response: { status: "already_in_status", currentStatus: "quarantined" },
    });

    expect(message.kind).toBe("notice");
    expect(message.text).toContain("“Karantinada”");
    expect(message.text).toContain("Şikâyet açık kaldı");
  });

  it("copes with an already-in-status answer that names no status", () => {
    const message = resolveMessage({ ok: true, response: { status: "already_in_status" } });

    expect(message.kind).toBe("notice");
    expect(message.text).toContain("Şikâyet açık kaldı");
  });

  it("says the number of pending reports changed, gives the new number, and that nothing was resolved", () => {
    const message = resolveMessage({
      ok: true,
      response: { status: "close_count_changed", closeCount: 4 },
    });

    expect(message.kind).toBe("notice");
    expect(message.text).toContain("(şimdi 4)");
    expect(message.text).toContain("Hiçbir şikâyet sonuçlanmadı");
  });

  it("copes with a changed-count answer that names no count", () => {
    const message = resolveMessage({ ok: true, response: { status: "close_count_changed" } });

    expect(message.kind).toBe("notice");
    expect(message.text).not.toContain("şimdi");
  });

  it("names the answer that was added", () => {
    expect(
      resolveMessage({ ok: true, response: { status: "resolved", answerText: "Çekiç" } }),
    ).toEqual({
      kind: "done",
      text: "“Çekiç” kabul edilen cevaplara eklendi ve şikâyet sonuçlandırıldı.",
    });
  });

  it("says an answer is accepted already, and that the report stayed open", () => {
    const message = resolveMessage({ ok: true, response: { status: "already_accepted" } });

    expect(message.kind).toBe("notice");
    expect(message.text).toContain("zaten kabul ediliyor");
    expect(message.text).toContain("Şikâyet açık kaldı");
  });

  it("explains a report with no usable typed answer and a rejected answer that is not listed", () => {
    for (const status of ["no_typed_answer", "unknown_rejected_answer"] as const) {
      const message = resolveMessage({ ok: true, response: { status } });

      expect(message.kind, status).toBe("notice");
      expect(message.text, status).toContain("Şikâyet açık kaldı");
    }
  });

  it("says the role or session is the problem on 401 and 403", () => {
    for (const status of [401, 403]) {
      const message = resolveMessage({ ok: false, reason: "http", status });

      expect(message.kind).toBe("error");
      expect(message.text).toContain("yetkin yok");
    }
  });

  it("says the report is gone on 404", () => {
    expect(resolveMessage({ ok: false, reason: "http", status: 404 })).toEqual({
      kind: "error",
      text: "Şikâyet bulunamadı.",
    });
  });

  it("asks to try again after a network error or a timeout", () => {
    for (const reason of ["network", "timeout"] as const) {
      const message = resolveMessage({ ok: false, reason });

      expect(message.kind).toBe("error");
      expect(message.text).toContain("Tekrar dene");
    }
  });

  it("says when to try again when the pace limit refused", () => {
    expect(
      resolveMessage({ ok: false, reason: "http", status: 429, retryAfterSeconds: 45 }),
    ).toEqual({
      kind: "error",
      text: "Çok hızlı gittin. 45 saniye sonra tekrar dene.",
    });
  });

  it("keeps the generic error for a 429 that names no wait", () => {
    expect(resolveMessage({ ok: false, reason: "http", status: 429 })).toEqual({
      kind: "error",
      text: "İşlem tamamlanamadı. Tekrar dene.",
    });
  });

  it("has a generic error for anything else", () => {
    expect(resolveMessage({ ok: false, reason: "http", status: 500 })).toEqual({
      kind: "error",
      text: "İşlem tamamlanamadı. Tekrar dene.",
    });
    expect(resolveMessage({ ok: false, reason: "invalid" }).kind).toBe("error");
  });
});
