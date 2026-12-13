import { describe, expect, it } from "vitest";

import {
  isConsensusMet,
  MEMBER_LIST_THRESHOLDS,
  REVIEW_CONSENSUS,
} from "./moderation-thresholds";

describe("MEMBER_LIST_THRESHOLDS", () => {
  it("matches the documented defaults: at least 10 resolved, accuracy below 40%, 50 per page", () => {
    expect(MEMBER_LIST_THRESHOLDS).toEqual({
      minResolvedReports: 10,
      lowAccuracyRate: 0.4,
      pageSize: 50,
    });
  });
});

describe("isConsensusMet", () => {
  it("requires at least minBrokenVerdicts and brokenOverSound dominance", () => {
    expect(isConsensusMet(REVIEW_CONSENSUS.minBrokenVerdicts - 1, 0)).toBe(false);
    expect(isConsensusMet(REVIEW_CONSENSUS.minBrokenVerdicts, 0)).toBe(true);
    expect(isConsensusMet(3, 2)).toBe(false);
    expect(isConsensusMet(4, 2)).toBe(true);
  });
});
