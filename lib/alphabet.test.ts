import { describe, expect, it } from "vitest";

import {
  alphabetIndex,
  compareByAlphabet,
  ENGLISH_ALPHABET,
  TURKISH_ALPHABET,
} from "./alphabet";

describe("compareByAlphabet", () => {
  it("sorts shuffled letters according to the Turkish alphabet", () => {
    const shuffled = ["z", "a", "ç", "i", "ö", "s", "ş", "o", "u", "ü", "c"];
    const sorted = shuffled.slice().sort(compareByAlphabet);

    expect(sorted).toEqual(["a", "c", "ç", "i", "o", "ö", "s", "ş", "u", "ü", "z"]);
  });

  it("restores the full alphabet from reversed order", () => {
    const reversed = TURKISH_ALPHABET.slice().reverse();
    expect(reversed.sort(compareByAlphabet)).toEqual([...TURKISH_ALPHABET]);
  });
});

describe("ENGLISH_ALPHABET", () => {
  it("contains a–z excluding only x (25 letters, no Turkish-only letters)", () => {
    expect([...ENGLISH_ALPHABET]).toEqual(
      [..."abcdefghijklmnopqrstuvwxyz"].filter((l) => l !== "x"),
    );
  });

  it("includes j, q, w and excludes ç, ö, ş, ü", () => {
    expect(ENGLISH_ALPHABET).toContain("w");
    expect(ENGLISH_ALPHABET).not.toContain("ç");
    expect(ENGLISH_ALPHABET).not.toContain("ö");
    expect(ENGLISH_ALPHABET).not.toContain("ş");
    expect(ENGLISH_ALPHABET).not.toContain("ü");
  });

  it("sorts by English alphabet when ENGLISH_ALPHABET is passed to compareByAlphabet", () => {
    const shuffled = ["z", "a", "w", "j", "q", "u"];
    const sorted = shuffled.slice().sort((a, b) => compareByAlphabet(a, b, ENGLISH_ALPHABET));

    expect(sorted).toEqual(["a", "j", "q", "u", "w", "z"]);
    expect(sorted).not.toEqual(shuffled.slice().sort(compareByAlphabet));
  });

  it("defaults alphabetIndex to the Turkish alphabet", () => {
    expect(alphabetIndex("ç")).toBe(TURKISH_ALPHABET.indexOf("ç"));
    expect(alphabetIndex("w")).toBe(-1);
    expect(alphabetIndex("w", ENGLISH_ALPHABET)).toBeGreaterThan(0);
  });
});

describe("TURKISH_ALPHABET remains stable", () => {
  it("keeps its 26 letters and exact order", () => {
    expect(TURKISH_ALPHABET).toEqual([
      "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
      "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
    ]);
  });
});
