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
  TRIAGE_REASON_LABELS,
} from "./labels";

describe("formatLetter", () => {
  it("uppercases with Turkish rules: i becomes İ, not I", () => {
    expect(formatLetter("i")).toBe("İ");
    expect(formatLetter("ç")).toBe("Ç");
    expect(formatLetter("ş")).toBe("Ş");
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

describe("TRIAGE_REASON_LABELS", () => {
  it("has a label for every triage reason", () => {
    expect(Object.keys(TRIAGE_REASON_LABELS).sort()).toEqual(
      ["broken_verdicts", "high_instant_pass", "hot_rejected_answer", "low_correct_rate"],
    );
  });

  it("says what the verdict reason means, in the panel's own words", () => {
    expect(TRIAGE_REASON_LABELS.broken_verdicts).toContain("hatalı");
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
