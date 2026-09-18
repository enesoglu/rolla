import { describe, expect, it } from "vitest";

import {
  isEndGameCommand,
  matchAnswer,
  OPEN_OUTCOMES,
  resolveOutcome,
  type GameAnswerOutcome,
} from "./answer";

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

describe("isEndGameCommand", () => {
  it("bitir yazımının büyük/küçük harf ve Türkçe karakter varyantlarını tanır", () => {
    expect(isEndGameCommand("bitir")).toBe(true);
    expect(isEndGameCommand("BİTİR")).toBe(true);
    expect(isEndGameCommand("Bitir")).toBe(true);
    expect(isEndGameCommand("bıtır")).toBe(true);
  });

  it("bitir olmayan girdileri reddeder", () => {
    expect(isEndGameCommand("bitirdim")).toBe(false);
    expect(isEndGameCommand("")).toBe(false);
    expect(isEndGameCommand("çekiç")).toBe(false);
  });

  // Not: cevabı gerçekten "bitir" olan bir soru olsaydı bu kural onu
  // gölgelerdi (oyuncu o soruyu asla doğru cevaplayamaz) — kabul edilebilir.
});

describe("OPEN_OUTCOMES", () => {
  const all: GameAnswerOutcome[] = ["correct", "wrong", "passed", "unanswered"];

  it("resolveOutcome'un cevaba izin verdiği durumlarla birebir aynı", () => {
    // record-answer'ın koşullu UPDATE'i bu kümeyi kullanır; state machine ile
    // ayrışırsa sayaç koruması sessizce bozulur.
    for (const outcome of all) {
      const allowsAnswer = resolveOutcome(outcome, { type: "answer", isCorrect: true }).allowed;
      expect(OPEN_OUTCOMES.includes(outcome as (typeof OPEN_OUTCOMES)[number]), outcome).toBe(
        allowsAnswer,
      );
    }
  });

  it("terminal durumlar (correct/wrong) kümede yok", () => {
    expect(OPEN_OUTCOMES).not.toContain("correct");
    expect(OPEN_OUTCOMES).not.toContain("wrong");
  });
});
