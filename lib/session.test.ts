import { describe, expect, it } from "vitest";

import { buildAnswerKey, summarizeSession } from "./session";

describe("summarizeSession", () => {
  it("returns all zeros for an empty list", () => {
    expect(summarizeSession([])).toEqual({
      correctCount: 0,
      wrongCount: 0,
      passCount: 0,
    });
  });

  it("counts outcomes accurately and excludes unanswered from all counters", () => {
    const answers: { outcome: "correct" | "wrong" | "passed" | "unanswered" }[] = [
      { outcome: "correct" },
      { outcome: "correct" },
      { outcome: "wrong" },
      { outcome: "passed" },
      { outcome: "unanswered" },
    ];

    expect(summarizeSession(answers)).toEqual({
      correctCount: 2,
      wrongCount: 1,
      passCount: 1,
    });
  });
});

describe("buildAnswerKey", () => {
  it("fills outcome and canonical answer for each row in alphabet order", () => {
    const rows = [
      { letter: "z", questionId: 3, clue: "zarif", outcome: "correct" as const, submittedAnswer: "zarif" },
      { letter: "a", questionId: 1, clue: "araba", outcome: "wrong" as const, submittedAnswer: "otomobil" },
      { letter: "ç", questionId: 2, clue: "çekiç", outcome: "passed" as const, submittedAnswer: null },
      { letter: "b", questionId: 4, clue: "balık", outcome: "unanswered" as const, submittedAnswer: null },
    ];
    const accepted = [
      { questionId: 1, answerText: "araba", isCanonical: true },
      { questionId: 2, answerText: "çekiç", isCanonical: true },
      { questionId: 3, answerText: "zarif", isCanonical: false },
      { questionId: 3, answerText: "zarafetli", isCanonical: true },
    ];

    expect(buildAnswerKey(rows, accepted)).toEqual([
      { letter: "a", questionId: 1, clue: "araba", outcome: "wrong", submittedAnswer: "otomobil", correctAnswer: "araba" },
      { letter: "b", questionId: 4, clue: "balık", outcome: "unanswered", submittedAnswer: null, correctAnswer: null },
      { letter: "ç", questionId: 2, clue: "çekiç", outcome: "passed", submittedAnswer: null, correctAnswer: "çekiç" },
      { letter: "z", questionId: 3, clue: "zarif", outcome: "correct", submittedAnswer: "zarif", correctAnswer: "zarafetli" },
    ]);
  });

  it("sets correctAnswer to null when no accepted answer exists", () => {
    const rows = [
      { letter: "a", questionId: 1, clue: "araba", outcome: "unanswered" as const, submittedAnswer: null },
    ];
    expect(buildAnswerKey(rows, [])[0].correctAnswer).toBeNull();
  });
});
