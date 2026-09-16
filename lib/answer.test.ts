import { describe, expect, it } from "vitest";

import { matchAnswer, resolveOutcome } from "./answer";

describe("matchAnswer", () => {
  const accepted = new Set(["cekic", "baslik"]);

  it("tam eşleşen doğru cevabı kabul eder", () => {
    expect(matchAnswer("çekiç", accepted)).toBe(true);
  });

  it("Türkçe karakter/boşluk/büyük-küçük harf varyantını kabul eder", () => {
    expect(matchAnswer("ÇEKİÇ", accepted)).toBe(true);
    expect(matchAnswer("Başlık", accepted)).toBe(true);
  });

  it("kabul listesinde olmayan cevabı reddeder", () => {
    expect(matchAnswer("tornavida", accepted)).toBe(false);
  });

  it("boş cevabı reddeder", () => {
    expect(matchAnswer("", accepted)).toBe(false);
  });
});

describe("resolveOutcome", () => {
  it("unanswered -> pas isteğiyle passed olur", () => {
    expect(resolveOutcome("unanswered", { type: "pass" })).toEqual({
      allowed: true,
      outcome: "passed",
    });
  });

  it("passed sonrası tekrar cevap kabul edilir (doğru)", () => {
    expect(resolveOutcome("passed", { type: "answer", isCorrect: true })).toEqual({
      allowed: true,
      outcome: "correct",
    });
  });

  it("passed sonrası tekrar cevap kabul edilir (yanlış)", () => {
    expect(resolveOutcome("passed", { type: "answer", isCorrect: false })).toEqual({
      allowed: true,
      outcome: "wrong",
    });
  });

  it("correct sonrası tekrar cevap reddedilir", () => {
    expect(resolveOutcome("correct", { type: "answer", isCorrect: true })).toEqual({
      allowed: false,
      outcome: "correct",
      reason: "already_resolved",
    });
  });

  it("wrong sonrası tekrar cevap reddedilir", () => {
    expect(resolveOutcome("wrong", { type: "pass" })).toEqual({
      allowed: false,
      outcome: "wrong",
      reason: "already_resolved",
    });
  });
});
