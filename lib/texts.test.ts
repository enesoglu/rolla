import { describe, expect, it } from "vitest";

import { ALPHABETS } from "./alphabet";
import { parseLocale, TEXTS, upperCase, type Locale } from "./texts";

/** Bir nesnenin tüm yaprak yollarını ("game.plateStates.idle") döker. */
function leafPaths(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    leafPaths(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("parseLocale", () => {
  it("yalnızca 'en' İngilizce; başka her değer Türkçe", () => {
    expect(parseLocale("en")).toBe("en");
    expect(parseLocale("tr")).toBe("tr");
    expect(parseLocale(undefined)).toBe("tr");
    expect(parseLocale("EN")).toBe("tr");
    expect(parseLocale("de")).toBe("tr");
    expect(parseLocale(["en", "tr"])).toBe("tr");
  });
});

describe("upperCase", () => {
  it("Türkçe 'i' → 'İ', İngilizce 'i' → 'I'", () => {
    expect(upperCase("i", "tr")).toBe("İ");
    expect(upperCase("i", "en")).toBe("I");
    expect(upperCase("ı", "tr")).toBe("I");
  });

  it("yerel verilmezse Türkçe", () => {
    expect(upperCase("i")).toBe("İ");
  });
});

describe("TEXTS", () => {
  it("iki dilin metin anahtarları aynı", () => {
    expect(leafPaths(TEXTS.en)).toEqual(leafPaths(TEXTS.tr));
  });

  it("her dil, alfabe tablosundaki bir dil", () => {
    expect(Object.keys(TEXTS).sort()).toEqual(Object.keys(ALPHABETS).sort());
  });

  it("hiçbir sabit metin boş değil", () => {
    for (const locale of Object.keys(TEXTS) as Locale[]) {
      for (const [path, value] of Object.entries(flatten(TEXTS[locale]))) {
        if (typeof value === "string") expect(value, `${locale}.${path}`).not.toBe("");
      }
    }
  });

  it("sayılı metinler iki dilde de sayıyı taşır", () => {
    expect(TEXTS.tr.game.scoreCorrect(6)).toBe("6 doğru");
    expect(TEXTS.en.game.scoreCorrect(6)).toBe("6 correct");
    expect(TEXTS.en.game.rateLimited(1)).toContain("1 second.");
    expect(TEXTS.en.game.rateLimited(7)).toContain("7 seconds.");
  });
});

function flatten(value: unknown, prefix = ""): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return { [prefix]: value };
  return Object.assign(
    {},
    ...Object.entries(value).map(([key, child]) =>
      flatten(child, prefix ? `${prefix}.${key}` : key),
    ),
  );
}
