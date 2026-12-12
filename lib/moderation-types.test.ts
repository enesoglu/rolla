import { describe, expect, it } from "vitest";

import { MAX_ROW_ID, parseReportType, parseRowId, REPORT_TYPES } from "./moderation-types";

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

describe("parseRowId", () => {
  it("accepts a positive integer written in digits", () => {
    expect(parseRowId("1")).toBe(1);
    expect(parseRowId("42")).toBe(42);
    expect(parseRowId("2147483647")).toBe(2_147_483_647);
  });

  it("rejects anything else, so a bad URL never reaches the query", () => {
    for (const bad of ["", "0", "-1", "01", "1.5", "1e3", " 1", "1 ", "abc", "1abc", "+1"]) {
      expect(parseRowId(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("rejects an id beyond the integer range of the column", () => {
    expect(parseRowId("2147483648")).toBeNull();
    expect(parseRowId("99999999999999999999")).toBeNull();
  });
});

describe("MAX_ROW_ID", () => {
  it("is the top of a Postgres integer, the one bound both id gates sit on", () => {
    expect(MAX_ROW_ID).toBe(2_147_483_647);
    expect(parseRowId(String(MAX_ROW_ID))).toBe(MAX_ROW_ID);
    expect(parseRowId(String(MAX_ROW_ID + 1))).toBeNull();
  });
});
