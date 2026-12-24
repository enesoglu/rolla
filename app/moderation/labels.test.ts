import { describe, expect, it } from "vitest";

import { answerOrigin, questionStatus, reportStatus, reportType, revisionType } from "../../db/schema";
import {
  ANSWER_ORIGIN_LABELS,
  formatDateTime,
  formatLetter,
  formatPercent,
  QUESTION_STATUS_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  REVISION_TYPE_LABELS,
  describeTriageReason,
  summarizeReports,
} from "./labels";

describe("formatLetter", () => {
  it("uppercases with Turkish rules: i becomes İ, not I", () => {
    expect(formatLetter("i", "tr")).toBe("İ");
    expect(formatLetter("ç", "tr")).toBe("Ç");
    expect(formatLetter("ş", "tr")).toBe("Ş");
  });

  it("uppercases an English question with English rules", () => {
    expect(formatLetter("i", "en")).toBe("I");
  });
});

describe("REPORT_TYPE_LABELS", () => {
  it("has a label for every report type in the schema", () => {
    expect(Object.keys(REPORT_TYPE_LABELS).sort()).toEqual([...reportType.enumValues].sort());
  });
});

describe("status and origin labels", () => {
  it("have a label for every value in the schema", () => {
    const keys = (labels: object) => Object.keys(labels).sort();

    expect(keys(REPORT_STATUS_LABELS)).toEqual([...reportStatus.enumValues].sort());
    expect(keys(QUESTION_STATUS_LABELS)).toEqual([...questionStatus.enumValues].sort());
    expect(keys(ANSWER_ORIGIN_LABELS)).toEqual([...answerOrigin.enumValues].sort());
    expect(keys(REVISION_TYPE_LABELS)).toEqual([...revisionType.enumValues].sort());
  });
});

describe("describeTriageReason", () => {
  const facts = {
    shown: 42,
    correct: 3,
    instantPass: 15,
    hotRejected: { normalizedAnswer: "yaz", count: 14 },
    brokenVerdicts: 5,
  };

  it("gives one plain sentence per reason with its numbers", () => {
    expect(describeTriageReason("low_correct_rate", facts)).toBe("42 oyunda 3 doğru");
    expect(describeTriageReason("high_instant_pass", facts)).toBe("42 oyunda 15 anında pas");
    expect(describeTriageReason("hot_rejected_answer", facts)).toBe("“yaz” cevabı 14 kez reddedildi");
    expect(describeTriageReason("broken_verdicts", facts)).toBe("5 üye “hatalı” dedi");
  });

  it("still says something when the rejected answer is unknown", () => {
    expect(describeTriageReason("hot_rejected_answer", { ...facts, hotRejected: null })).toContain(
      "reddedildi",
    );
  });
});

describe("summarizeReports", () => {
  const report = (type: "wrong_answer" | "bad_clue" | "alt_answer_valid" | "inappropriate", typed: string | null = null) => ({
    type,
    userTypedAnswer: typed,
  });

  it("sums up players who typed the same answer, ignoring case", () => {
    expect(
      summarizeReports([
        report("alt_answer_valid", "kütüphane"),
        report("alt_answer_valid", "Kütüphane"),
        report("alt_answer_valid", " kütüphane "),
      ]),
    ).toEqual(["3 oyuncu “kütüphane” yazdı"]);
  });

  it("counts the other reports by type", () => {
    expect(summarizeReports([report("bad_clue"), report("bad_clue"), report("inappropriate")])).toEqual([
      "2 bildirim: ipucu bozuk",
      "1 bildirim: uygunsuz içerik",
    ]);
  });

  it("counts a valid-answer report without a typed answer by type", () => {
    expect(summarizeReports([report("alt_answer_valid")])).toEqual([
      "1 bildirim: başka cevap geçerli",
    ]);
  });
});

describe("formatPercent", () => {
  it("rounds to a whole percentage", () => {
    expect(formatPercent(1, 4)).toBe("%25");
    expect(formatPercent(1, 3)).toBe("%33");
    expect(formatPercent(2, 3)).toBe("%67");
    expect(formatPercent(0, 8)).toBe("%0");
  });

  it("gives a dash when there is nothing to divide by", () => {
    expect(formatPercent(0, 0)).toBe("—");
  });
});

describe("formatDateTime", () => {
  it("shows Istanbul time whatever the server's time zone is", () => {
    // 12:00 UTC is 15:00 in Istanbul (UTC+3, no daylight saving).
    expect(formatDateTime(new Date(Date.UTC(2026, 8, 19, 12, 0)))).toContain("15:00");
  });
});
