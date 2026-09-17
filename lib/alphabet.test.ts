import { describe, expect, it } from "vitest";

import { compareByAlphabet, TURKISH_ALPHABET } from "./alphabet";

describe("compareByAlphabet", () => {
  it("karışık sırada verilen harfleri Türkçe alfabe sırasına göre sıralar", () => {
    const shuffled = ["z", "a", "ç", "i", "ö", "s", "ş", "o", "u", "ü", "c"];
    const sorted = shuffled.slice().sort(compareByAlphabet);

    expect(sorted).toEqual(["a", "c", "ç", "i", "o", "ö", "s", "ş", "u", "ü", "z"]);
  });

  it("tüm alfabeyi ters sıradan doğru sıraya döndürür", () => {
    const reversed = TURKISH_ALPHABET.slice().reverse();
    expect(reversed.sort(compareByAlphabet)).toEqual([...TURKISH_ALPHABET]);
  });
});
