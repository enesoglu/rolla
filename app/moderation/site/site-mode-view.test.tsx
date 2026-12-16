import { describe, expect, it } from "vitest";

import { textOf } from "../../../tests/support/element-tree";
import { SiteModeView } from "./site-mode-view";

const base = {
  mode: "open" as const,
  source: "db" as const,
  changedAt: new Date("2026-12-14T12:00:00Z"),
  changedBy: "admin-1",
  reason: "Yönetici değiştirdi",
};

describe("SiteModeView", () => {
  it("names the current mode and who changed it last", () => {
    const text = textOf(SiteModeView({ state: base, changedByName: "Deniz", form: null }));
    expect(text).toContain("Açık: misafirler oynayabilir");
    expect(text).toContain("Son değişiklik:");
    expect(text).toContain("Deniz");
    expect(text).toContain("Yönetici değiştirdi");
    expect(text).not.toContain("ROLLA_SITE_MODE");
  });

  it("credits an automatic change to the fuse", () => {
    const state = { ...base, mode: "login" as const, changedBy: null, reason: "Misafir oyunu sınırı aşıldı (dakikada 60)" };
    const text = textOf(SiteModeView({ state, changedByName: null, form: null }));
    expect(text).toContain("Girişli: oynamak için giriş gerekli");
    expect(text).toContain("Otomatik sigorta");
    expect(text).toContain("Misafir oyunu sınırı aşıldı (dakikada 60)");
  });

  it("warns when the server's env setting overrides the panel", () => {
    const state = { ...base, mode: "closed" as const, source: "env" as const };
    const text = textOf(SiteModeView({ state, changedByName: "Deniz", form: null }));
    expect(text).toContain("Kapalı: bakım ekranı");
    expect(text).toContain("Sunucudaki ROLLA_SITE_MODE ayarı bu seçimi geçersiz kılıyor.");
  });

  it("says nothing was changed yet on a fresh database", () => {
    const state = { mode: "login" as const, source: "default" as const, changedAt: null, changedBy: null, reason: null };
    const text = textOf(SiteModeView({ state, changedByName: null, form: null }));
    expect(text).toContain("Henüz değiştirilmedi");
    expect(text).not.toContain("Otomatik sigorta");
  });
});
