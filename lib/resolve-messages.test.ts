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

  it("has a generic error for anything else", () => {
    expect(resolveMessage({ ok: false, reason: "http", status: 500 })).toEqual({
      kind: "error",
      text: "İşlem tamamlanamadı. Tekrar dene.",
    });
    expect(resolveMessage({ ok: false, reason: "invalid" }).kind).toBe("error");
  });
});
