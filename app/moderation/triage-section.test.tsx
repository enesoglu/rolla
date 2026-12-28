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
  locale: "tr", letter: "i",
  clue: "Soğuk mevsim",
  difficulty: 2,
  status: "active",
  shown: 12,
  correct: 3,
  instantPass: 6,
  hotRejected: { normalizedAnswer: "yaz", displayText: "yaz", count: 14 },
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

    expect(links.map((el) => el.props.href)).toEqual(["/moderation/questions/4", "/moderation/questions/8"]);
    for (const link of links) expect(textOf(link)).toBe("İncele");
  });

  it("has no links when there are no rows", () => {
    expect(findAll(TriageSection({ rows: [], thresholds }), (el) => "href" in el.props)).toEqual([]);
  });

  it("shows the letter (Turkish uppercase) and the clue", () => {
    const tree = TriageSection({ rows: [row], thresholds });
    const text = textOf(tree);

    const plates = findAll(tree, (el) => el.props["data-state"] === "idle", { expand: true });
    expect(plates.map((el) => textOf(el))).toEqual(["İ"]);
    expect(findAll(tree, (el) => el.props.className === "sr-only").map((el) => textOf(el))).toEqual([
      "İ harfi",
    ]);
    expect(text).toContain("Soğuk mevsim");
  });

  it("says why each row is listed, one sentence per reason with its numbers", () => {
    const text = textOf(TriageSection({ rows: [row], thresholds }));

    expect(text).toContain("12 oyunda 3 doğru");
    expect(text).toContain("12 oyunda 6 anında pas");
    expect(text).toContain("“yaz” cevabı 14 kez reddedildi");
  });

  it("renders the member-verdicts reason like any other", () => {
    const text = textOf(
      TriageSection({ rows: [{ ...row, reasons: ["broken_verdicts"] }], thresholds }),
    );

    expect(text).toContain("5 üye “hatalı” dedi");
    expect(text).not.toContain("12 oyunda 3 doğru");
  });

  it("lists only the reasons that apply", () => {
    const text = textOf(
      TriageSection({
        rows: [{ ...row, reasons: ["low_correct_rate"], hotRejected: null }],
        thresholds,
      }),
    );

    expect(text).toContain("12 oyunda 3 doğru");
    expect(text).not.toContain("12 oyunda 6 anında pas");
    expect(text).not.toContain("kez reddedildi");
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

    expect(text).toContain("En az 7 kez gösterilen");
    expect(text).toContain("%20 altındaysa");
    expect(text).toContain("%35 ve üzeriyse");
    expect(text).toContain("9 veya daha çok kez");
  });

  it("names the member verdicts among the reasons, with their threshold", () => {
    const text = textOf(TriageSection({ rows: [], thresholds }));

    expect(text).toContain("soru kontrolünde");
    expect(text).not.toContain("/review");
    expect(text).toContain("en az 4 üye “hatalı” dediyse");
  });

  it("says so when there is nothing suspicious", () => {
    expect(textOf(TriageSection({ rows: [], thresholds }))).toContain("Şu an şüpheli soru yok.");
  });
});
