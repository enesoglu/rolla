import { describe, expect, it } from "vitest";

import { answerOrigin, questionStatus, reportStatus, reportType, revisionType } from "../../db/schema";
import {
  ANSWER_ORIGIN_LABELS,
  formatDateTime,
  formatLetter,
  QUESTION_STATUS_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  REVISION_TYPE_LABELS,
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

describe("formatDateTime", () => {
  it("shows Istanbul time whatever the server's time zone is", () => {
    // 12:00 UTC is 15:00 in Istanbul (UTC+3, no daylight saving).
    expect(formatDateTime(new Date(Date.UTC(2026, 8, 19, 12, 0)))).toContain("15:00");
  });
});
