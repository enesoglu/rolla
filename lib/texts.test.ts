import { describe, expect, it } from "vitest";

import { ALPHABETS } from "./alphabet";
import { localePath, parseLocale, TEXTS, upperCase, type Locale } from "./texts";

/** Lists every leaf path of an object (e.g. "game.plateStates.idle"). */
function leafPaths(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    leafPaths(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("parseLocale", () => {
  it("only 'en' selects English; everything else defaults to Turkish", () => {
    expect(parseLocale("en")).toBe("en");
    expect(parseLocale("tr")).toBe("tr");
    expect(parseLocale(undefined)).toBe("tr");
    expect(parseLocale("EN")).toBe("tr");
    expect(parseLocale("de")).toBe("tr");
    expect(parseLocale(["en", "tr"])).toBe("tr");
  });
});

describe("localePath", () => {
  it("keeps Turkish paths bare and appends ?lang=en for English routes", () => {
    expect(localePath("/", "tr")).toBe("/");
    expect(localePath("/play", "tr")).toBe("/play");
    expect(localePath("/login", "tr")).toBe("/login");
    expect(localePath("/", "en")).toBe("/?lang=en");
    expect(localePath("/play", "en")).toBe("/play?lang=en");
    expect(localePath("/login", "en")).toBe("/login?lang=en");
  });
});

describe("upperCase", () => {
  it("maps Turkish 'i' -> 'İ' and English 'i' -> 'I'", () => {
    expect(upperCase("i", "tr")).toBe("İ");
    expect(upperCase("i", "en")).toBe("I");
    expect(upperCase("ı", "tr")).toBe("I");
  });

  it("defaults to Turkish when no locale is provided", () => {
    expect(upperCase("i")).toBe("İ");
  });
});

describe("TEXTS", () => {
  it("has identical text keys across both locales", () => {
    expect(leafPaths(TEXTS.en)).toEqual(leafPaths(TEXTS.tr));
  });

  it("matches the locales in ALPHABETS", () => {
    expect(Object.keys(TEXTS).sort()).toEqual(Object.keys(ALPHABETS).sort());
  });

  it("has no empty static strings", () => {
    for (const locale of Object.keys(TEXTS) as Locale[]) {
      for (const [path, value] of Object.entries(flatten(TEXTS[locale]))) {
        if (typeof value === "string") expect(value, `${locale}.${path}`).not.toBe("");
      }
    }
  });

  it("includes the numeric argument in parameterized strings", () => {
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
