import { describe, expect, it } from "vitest";

import { summarizeSession } from "./session";

describe("summarizeSession", () => {
  it("boş listede tüm sayaçlar sıfır döner", () => {
    expect(summarizeSession([])).toEqual({
      correctCount: 0,
      wrongCount: 0,
      passCount: 0,
    });
  });

  it("karışık outcome listesinde doğru sayar, unanswered'ı hiçbir sayaca eklemez", () => {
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
