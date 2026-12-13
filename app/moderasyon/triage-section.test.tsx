import { describe, expect, it } from "vitest";

import type { TriageThresholds } from "../../lib/moderation-thresholds";
import type { TriageRow } from "../../lib/moderation-triage";
import { findAll, textOf } from "../../tests/support/element-tree";
import { TriageSection } from "./triage-section";

const thresholds: TriageThresholds = {
  minShown: 7,
  lowCorrectRate: 0.2,
  highInstantPassRate: 0.35,
  hotRejectedCount: 9,
  brokenVerdicts: 4,
};

const row: TriageRow = {
  questionId: 4,
  letter: "i",
  clue: "Soğuk mevsim",
  difficulty: 2,
  status: "active",
  shown: 12,
  correct: 3,
  instantPass: 6,
  hotRejected: { normalizedAnswer: "yaz", count: 14 },
  brokenVerdicts: 5,
  reasons: ["low_correct_rate", "high_instant_pass", "hot_rejected_answer"],
};

describe("TriageSection", () => {
  it("links each row to its question's detail screen", () => {
    const tree = TriageSection({
      rows: [row, { ...row, questionId: 8, clue: "another clue" }],
      thresholds,
    });

    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((el) => el.props.href)).toEqual(["/moderasyon/soru/4", "/moderasyon/soru/8"]);
    for (const link of links) expect(textOf(link)).toBe("Soruyu incele");
  });

  it("has no links when there are no rows", () => {
    expect(findAll(TriageSection({ rows: [], thresholds }), (el) => "href" in el.props)).toEqual([]);
  });

  it("shows the letter (Turkish uppercase) and the clue", () => {
    const text = textOf(TriageSection({ rows: [row], thresholds }));

    expect(text).toContain("İ");
    expect(text).toContain("Soğuk mevsim");
  });

  it("shows how many times the question was shown and its difficulty, so a small sample can be weighed", () => {
    const text = textOf(TriageSection({ rows: [row], thresholds }));

    expect(text).toContain("Gösterilme: 12");
    expect(text).toContain("Zorluk: 2");
  });

  it("shows the counters with their percentages", () => {
    const text = textOf(TriageSection({ rows: [row], thresholds }));

    expect(text).toContain("Doğru: 3 (%25)");
    expect(text).toContain("Anında pas: 6 (%50)");
  });

  it("says why each row is listed, naming the hot rejected answer", () => {
    const text = textOf(TriageSection({ rows: [row], thresholds }));

    expect(text).toContain("Düşük doğru bilme oranı");
    expect(text).toContain("Yüksek anında pas oranı");
    expect(text).toContain("Sık tekrar eden reddedilen cevap: “yaz” (14 kez)");
  });

  it("renders the member-verdicts reason like any other", () => {
    const text = textOf(
      TriageSection({ rows: [{ ...row, reasons: ["broken_verdicts"] }], thresholds }),
    );

    expect(text).toContain("Üyelerin “hatalı” hükümleri (konsensüsün altında)");
    expect(text).not.toContain("Düşük doğru bilme oranı");
  });

  it("lists only the reasons that apply", () => {
    const text = textOf(
      TriageSection({
        rows: [{ ...row, reasons: ["low_correct_rate"], hotRejected: null }],
        thresholds,
      }),
    );

    expect(text).toContain("Düşük doğru bilme oranı");
    expect(text).not.toContain("Yüksek anında pas oranı");
    expect(text).not.toContain("Sık tekrar eden");
  });

  it("keeps the order it is given, so the most shown stay on top", () => {
    const text = textOf(
      TriageSection({
        rows: [
          { ...row, questionId: 1, clue: "first clue", shown: 30 },
          { ...row, questionId: 2, clue: "second clue", shown: 9 },
        ],
        thresholds,
      }),
    );

    expect(text.indexOf("first clue")).toBeLessThan(text.indexOf("second clue"));
  });

  it("explains the criteria with the thresholds it was given, not with numbers of its own", () => {
    const text = textOf(TriageSection({ rows: [], thresholds }));

    expect(text).toContain("en az 7 kez");
    expect(text).toContain("%20 altında");
    expect(text).toContain("%35 ve üzeri");
    expect(text).toContain("9 veya daha çok kez");
  });

  it("says so when there is nothing suspicious", () => {
    expect(textOf(TriageSection({ rows: [], thresholds }))).toContain("Şu an şüpheli soru yok.");
  });

  it("shows a dash instead of a percentage for a question with no showings", () => {
    const text = textOf(TriageSection({ rows: [{ ...row, shown: 0, correct: 0, instantPass: 0 }], thresholds }));

    expect(text).toContain("Doğru: 0 (—)");
  });
});
