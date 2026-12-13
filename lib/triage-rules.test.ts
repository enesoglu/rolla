import { describe, expect, it } from "vitest";

import { TRIAGE_THRESHOLDS, type TriageThresholds } from "./moderation-thresholds";
import { compareTriageRows, triageReasons, type TriageFacts } from "./triage-rules";

/** Round numbers of their own, so every boundary is exact and none depends on the production values. */
const T: TriageThresholds = {
  minShown: 10,
  lowCorrectRate: 0.5,
  highInstantPassRate: 0.4,
  hotRejectedCount: 3,
  brokenVerdicts: 2,
};

const facts = (overrides: Partial<TriageFacts> = {}): TriageFacts => ({
  shown: 0,
  correct: 0,
  instantPass: 0,
  topRejectedCount: null,
  brokenVerdicts: 0,
  soundVerdicts: 0,
  ...overrides,
});

describe("triageReasons — low correct rate", () => {
  it("flags a rate strictly below the threshold", () => {
    expect(triageReasons(facts({ shown: 10, correct: 4 }), T)).toEqual(["low_correct_rate"]);
  });

  it("does not flag a rate exactly at the threshold", () => {
    expect(triageReasons(facts({ shown: 10, correct: 5 }), T)).toEqual([]);
  });

  it("does not flag a rate above it", () => {
    expect(triageReasons(facts({ shown: 10, correct: 9 }), T)).toEqual([]);
  });

  it("does not flag a question shown fewer times than the minimum, however bad", () => {
    expect(triageReasons(facts({ shown: 9, correct: 0 }), T)).toEqual([]);
  });

  it("flags a question shown exactly the minimum number of times", () => {
    expect(triageReasons(facts({ shown: 10, correct: 0 }), T)).toEqual(["low_correct_rate"]);
  });
});

describe("triageReasons — high instant pass", () => {
  it("flags a rate at the threshold", () => {
    // 4 of 10 = 0.4, and 0 correct is also a low correct rate: look at this reason only.
    expect(triageReasons(facts({ shown: 10, correct: 10, instantPass: 4 }), T)).toEqual([
      "high_instant_pass",
    ]);
  });

  it("does not flag a rate below it", () => {
    expect(triageReasons(facts({ shown: 10, correct: 10, instantPass: 3 }), T)).toEqual([]);
  });

  it("does not flag a question shown fewer times than the minimum", () => {
    expect(triageReasons(facts({ shown: 9, correct: 9, instantPass: 9 }), T)).toEqual([]);
  });
});

describe("triageReasons — hot rejected answer", () => {
  it("flags a rejected answer typed at least the threshold number of times", () => {
    expect(triageReasons(facts({ topRejectedCount: 3 }), T)).toEqual(["hot_rejected_answer"]);
    expect(triageReasons(facts({ topRejectedCount: 30 }), T)).toEqual(["hot_rejected_answer"]);
  });

  it("does not flag one typed fewer times, or a question with none", () => {
    expect(triageReasons(facts({ topRejectedCount: 2 }), T)).toEqual([]);
    expect(triageReasons(facts({ topRejectedCount: null }), T)).toEqual([]);
  });

  it("does not need the question to have been shown a minimum number of times", () => {
    expect(triageReasons(facts({ shown: 0, topRejectedCount: 3 }), T)).toEqual(["hot_rejected_answer"]);
  });
});

describe("triageReasons — broken verdicts from members", () => {
  it("flags a question with at least the threshold number of live broken verdicts", () => {
    expect(triageReasons(facts({ brokenVerdicts: 2 }), T)).toEqual(["broken_verdicts"]);
    expect(triageReasons(facts({ brokenVerdicts: 3, soundVerdicts: 2 }), T)).toEqual([
      "broken_verdicts",
    ]);
  });

  it("does not flag one verdict short, or a question with none", () => {
    expect(triageReasons(facts({ brokenVerdicts: 1 }), T)).toEqual([]);
    expect(triageReasons(facts({ brokenVerdicts: 0 }), T)).toEqual([]);
  });

  it("needs no play telemetry at all: a never-shown question is still flagged", () => {
    expect(triageReasons(facts({ shown: 0, brokenVerdicts: 2 }), T)).toEqual(["broken_verdicts"]);
  });

  it("reads the threshold from the shared constants by default", () => {
    const { brokenVerdicts } = TRIAGE_THRESHOLDS;

    expect(triageReasons(facts({ brokenVerdicts }))).toEqual(["broken_verdicts"]);
    expect(triageReasons(facts({ brokenVerdicts: brokenVerdicts - 1 }))).toEqual([]);
  });

  it("flags only what the consensus has NOT already settled: 3 broken + 2 sound yes, 3 broken + 1 sound no", () => {
    // Üretim sayılarıyla (konsensüs: en az 3 hatalı, hatalı sağlamın en az
    // 2 katı): 3+2 konsensüsün altında — listeyle; 3+1 kuralı dolduruyor —
    // öyle bir soru zaten karantinaya girmiş olmalıydı, listenin işi değil.
    expect(triageReasons(facts({ brokenVerdicts: 3, soundVerdicts: 2 }))).toEqual(["broken_verdicts"]);
    expect(triageReasons(facts({ brokenVerdicts: 3, soundVerdicts: 1 }))).toEqual([]);
    expect(triageReasons(facts({ brokenVerdicts: 4, soundVerdicts: 1 }))).toEqual([]);
  });

  it("sound verdicts do not mute the flag until they meet the consensus", () => {
    expect(triageReasons(facts({ brokenVerdicts: 2, soundVerdicts: 1 }), T)).toEqual([
      "broken_verdicts",
    ]);
  });
});

describe("triageReasons — several criteria, and the defaults", () => {
  it("reports every criterion a question meets", () => {
    expect(
      triageReasons(
        facts({ shown: 10, correct: 0, instantPass: 5, topRejectedCount: 8, brokenVerdicts: 2 }),
        T,
      ),
    ).toEqual(["low_correct_rate", "high_instant_pass", "hot_rejected_answer", "broken_verdicts"]);
  });

  it("never divides by zero for a question that was never shown", () => {
    expect(triageReasons(facts({ shown: 0 }), { ...T, minShown: 0 })).toEqual([]);
  });

  it("reads the thresholds from the shared constants by default", () => {
    const { minShown, hotRejectedCount } = TRIAGE_THRESHOLDS;

    expect(triageReasons(facts({ shown: minShown, correct: 0 }))).toContain("low_correct_rate");
    expect(triageReasons(facts({ shown: minShown - 1, correct: 0 }))).toEqual([]);
    expect(triageReasons(facts({ topRejectedCount: hotRejectedCount }))).toEqual(["hot_rejected_answer"]);
    expect(triageReasons(facts({ topRejectedCount: hotRejectedCount - 1 }))).toEqual([]);
  });
});

describe("compareTriageRows", () => {
  const row = (shown: number, letter: string, questionId: number) => ({ shown, letter, questionId });

  it("puts the most shown first", () => {
    const rows = [row(6, "a", 1), row(20, "b", 2), row(9, "c", 3)];

    expect(rows.sort(compareTriageRows).map((r) => r.shown)).toEqual([20, 9, 6]);
  });

  it("breaks a tie by Turkish alphabet order, not code point order", () => {
    const rows = [row(5, "d", 1), row(5, "ç", 2), row(5, "c", 3), row(5, "z", 4)];

    expect(rows.sort(compareTriageRows).map((r) => r.letter)).toEqual(["c", "ç", "d", "z"]);
  });

  it("breaks a remaining tie by question id", () => {
    const rows = [row(5, "a", 9), row(5, "a", 3)];

    expect(rows.sort(compareTriageRows).map((r) => r.questionId)).toEqual([3, 9]);
  });
});
