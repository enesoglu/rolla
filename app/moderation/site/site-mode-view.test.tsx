import { describe, expect, it } from "vitest";

import { textOf } from "../../../tests/support/element-tree";
import { SiteModeView, sinceLine, yearAblative } from "./site-mode-view";

const base = {
  mode: "open" as const,
  source: "db" as const,
  changedAt: new Date("2026-12-14T12:00:00Z"),
  changedBy: "admin-1",
  reason: "Yönetici değiştirdi",
};

describe("SiteModeView", () => {
  it("names the current mode, says since when, and who changed it last", () => {
    const text = textOf(SiteModeView({ state: base, changedByName: "Deniz", form: null }));
    expect(text).toContain("Site açık");
    expect(text).toContain("14 Aralık 2026'dan beri.");
    expect(text).toContain("Deniz");
    // The admin's stored reason is boilerplate ("Changed by admin"); the name says it.
    expect(text).not.toContain("Yönetici değiştirdi");
    expect(text).not.toContain("ROLLA_SITE_MODE");
  });

  it("credits an automatic change to the fuse with its reason", () => {
    const state = { ...base, mode: "login" as const, changedBy: null, reason: "Misafir oyunu sınırı aşıldı (dakikada 60)" };
    const text = textOf(SiteModeView({ state, changedByName: null, form: null }));
    expect(text).toContain("Site girişli");
    expect(text).toContain("14 Aralık 2026'dan beri.");
    expect(text).toContain("Otomatik sigorta");
    expect(text).toContain("Misafir oyunu sınırı aşıldı (dakikada 60)");
  });

  it("warns when the server's env setting overrides the panel", () => {
    const state = { ...base, mode: "closed" as const, source: "env" as const };
    const text = textOf(SiteModeView({ state, changedByName: "Deniz", form: null }));
    expect(text).toContain("Site kapalı");
    expect(text).toContain("Sunucudaki ROLLA_SITE_MODE ayarı bu seçimi geçersiz kılıyor.");
  });

  it("says nothing was changed yet on a fresh database", () => {
    const state = { mode: "login" as const, source: "default" as const, changedAt: null, changedBy: null, reason: null };
    const text = textOf(SiteModeView({ state, changedByName: null, form: null }));
    expect(text).toContain("Henüz değiştirilmedi");
    expect(text).not.toContain("Otomatik sigorta");
    expect(text).not.toContain("beri.");
  });

  it("falls back to a generic admin when the account has no stored name", () => {
    const text = textOf(SiteModeView({ state: base, changedByName: null, form: null }));
    expect(text).toContain("Bir yönetici");
  });

  it("writes the year's case ending as the year is read aloud", () => {
    expect(yearAblative(2026)).toBe("'dan");
    expect(yearAblative(2027)).toBe("'den");
    expect(yearAblative(2033)).toBe("'ten");
    expect(yearAblative(2040)).toBe("'tan");
  });

  it("composes the full since line for every year the site may outlive us", () => {
    // 2026–2035 and 2040: altı/yedi/sekiz/dokuz, otuz, bir/iki/üç/dört/beş, kırk.
    const endings: Record<number, string> = {
      2026: "dan", 2027: "den", 2028: "den", 2029: "dan", 2030: "dan",
      2031: "den", 2032: "den", 2033: "ten", 2034: "ten", 2035: "ten",
      2040: "tan",
    };
    for (const [year, ending] of Object.entries(endings)) {
      // 12:00 UTC is 15:00 in Istanbul: the same day in both places.
      expect(sinceLine(new Date(`${year}-12-12T12:00:00Z`))).toBe(
        `12 Aralık ${year}'${ending} beri.`,
      );
    }
  });
});
