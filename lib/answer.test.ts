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

  it("accepts an exact matching answer", () => {
    expect(matchAnswer("çekiç", accepted)).toBe(true);
  });

  it("accepts Turkish character, whitespace, and case variants", () => {
    expect(matchAnswer("ÇEKİÇ", accepted)).toBe(true);
    expect(matchAnswer("Başlık", accepted)).toBe(true);
  });

  it("rejects answers not in the accepted set", () => {
    expect(matchAnswer("tornavida", accepted)).toBe(false);
  });

  it("rejects an empty answer", () => {
    expect(matchAnswer("", accepted)).toBe(false);
  });
});

describe("resolveOutcome", () => {
  it("unanswered -> passed on pass", () => {
    expect(resolveOutcome("unanswered", { type: "pass" })).toEqual({
      allowed: true,
      outcome: "passed",
    });
  });

  it("passed -> correct on right answer", () => {
    expect(resolveOutcome("passed", { type: "answer", isCorrect: true })).toEqual({
      allowed: true,
      outcome: "correct",
    });
  });

  it("passed -> wrong on wrong answer", () => {
    expect(resolveOutcome("passed", { type: "answer", isCorrect: false })).toEqual({
      allowed: true,
      outcome: "wrong",
    });
  });

  it("rejects a second answer after correct", () => {
    expect(resolveOutcome("correct", { type: "answer", isCorrect: true })).toEqual({
      allowed: false,
      outcome: "correct",
      reason: "already_resolved",
    });
  });

  it("rejects a pass after wrong", () => {
    expect(resolveOutcome("wrong", { type: "pass" })).toEqual({
      allowed: false,
      outcome: "wrong",
      reason: "already_resolved",
    });
  });
});

describe("isEndGameCommand", () => {
  it("recognizes case and Turkish character variants of 'bitir' for Turkish (default)", () => {
    expect(isEndGameCommand("bitir")).toBe(true);
    expect(isEndGameCommand("BİTİR")).toBe(true);
    expect(isEndGameCommand("Bitir")).toBe(true);
    expect(isEndGameCommand("bıtır")).toBe(true);
    expect(isEndGameCommand("bitir", "tr")).toBe(true);
  });

  it("does not treat 'finish' as the end-game command in Turkish", () => {
    expect(isEndGameCommand("finish")).toBe(false);
    expect(isEndGameCommand("finish", "tr")).toBe(false);
  });

  it("recognizes 'finish' variants for English and rejects 'bitir'", () => {
    expect(isEndGameCommand("finish", "en")).toBe(true);
    expect(isEndGameCommand("FINISH", "en")).toBe(true);
    expect(isEndGameCommand("  Finish  ", "en")).toBe(true);
    expect(isEndGameCommand("bitir", "en")).toBe(false);
  });

  it("rejects non-command inputs", () => {
    expect(isEndGameCommand("bitirdim")).toBe(false);
    expect(isEndGameCommand("finished", "en")).toBe(false);
    expect(isEndGameCommand("")).toBe(false);
    expect(isEndGameCommand("çekiç")).toBe(false);
  });
});

describe("OPEN_OUTCOMES", () => {
  const all: GameAnswerOutcome[] = ["correct", "wrong", "passed", "unanswered"];

  it("matches the exact outcomes resolveOutcome allows answering from", () => {
    for (const outcome of all) {
      const allowsAnswer = resolveOutcome(outcome, { type: "answer", isCorrect: true }).allowed;
      expect(OPEN_OUTCOMES.includes(outcome as (typeof OPEN_OUTCOMES)[number]), outcome).toBe(
        allowsAnswer,
      );
    }
  });

  it("excludes terminal outcomes (correct/wrong)", () => {
    expect(OPEN_OUTCOMES).not.toContain("correct");
    expect(OPEN_OUTCOMES).not.toContain("wrong");
  });
});
