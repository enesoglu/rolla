import { describe, expect, it } from "vitest";

import { parseReportType, REPORT_TYPES } from "./moderation-types";

describe("parseReportType", () => {
  it("accepts every report type in the schema", () => {
    expect(REPORT_TYPES.length).toBeGreaterThan(0);
    for (const type of REPORT_TYPES) {
      expect(parseReportType(type)).toBe(type);
    }
  });

  it("treats anything else as no filter", () => {
    expect(parseReportType(undefined)).toBeNull();
    expect(parseReportType("")).toBeNull();
    expect(parseReportType("nonsense")).toBeNull();
    expect(parseReportType("BAD_CLUE")).toBeNull();
    expect(parseReportType(" bad_clue")).toBeNull();
  });

  it("treats a repeated parameter as no filter, even when every value is valid", () => {
    expect(parseReportType(["bad_clue", "wrong_answer"])).toBeNull();
    expect(parseReportType(["bad_clue"])).toBeNull();
  });
});
