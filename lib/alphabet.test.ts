import { describe, expect, it } from "vitest";

import {
  alphabetIndex,
  compareByAlphabet,
  ENGLISH_ALPHABET,
  TURKISH_ALPHABET,
} from "./alphabet";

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

describe("ENGLISH_ALPHABET", () => {
  it("a–z'den yalnızca x eksik: 25 harf, Türkçeye özgü harf yok", () => {
    expect([...ENGLISH_ALPHABET]).toEqual(
      [..."abcdefghijklmnopqrstuvwxyz"].filter((l) => l !== "x"),
    );
  });

  it("Türkçe dışı harfleri (j, q, w) kapsar, Türkçe harfleri (ç, ö, ş, ü) kapsamaz", () => {
    expect(ENGLISH_ALPHABET).toContain("w");
    expect(ENGLISH_ALPHABET).not.toContain("ç");
    expect(ENGLISH_ALPHABET).not.toContain("ö");
    expect(ENGLISH_ALPHABET).not.toContain("ş");
    expect(ENGLISH_ALPHABET).not.toContain("ü");
  });

  it("compareByAlphabet İngilizce alfabeyi parametre alınca İngilizce sıralar", () => {
    const shuffled = ["z", "a", "w", "j", "q", "u"];
    const sorted = shuffled.slice().sort((a, b) => compareByAlphabet(a, b, ENGLISH_ALPHABET));

    expect(sorted).toEqual(["a", "j", "q", "u", "w", "z"]);
    expect(sorted).not.toEqual(shuffled.slice().sort(compareByAlphabet));
  });

  it("alphabetIndex varsayılan olarak Türkçe alfabeyi kullanır", () => {
    expect(alphabetIndex("ç")).toBe(TURKISH_ALPHABET.indexOf("ç"));
    expect(alphabetIndex("w")).toBe(-1);
    expect(alphabetIndex("w", ENGLISH_ALPHABET)).toBeGreaterThan(0);
  });
});

describe("TURKISH_ALPHABET sabit kalır", () => {
  it("adı, 26 harfi ve sırası değişmez — Türkçe davranış bundan bağımlı", () => {
    expect(TURKISH_ALPHABET).toEqual([
      "a", "b", "c", "ç", "d", "e", "f", "g", "h", "i", "k", "l", "m", "n", "o",
      "ö", "p", "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
    ]);
  });
});
