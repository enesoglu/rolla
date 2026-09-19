import { describe, expect, it } from "vitest";

import { reportType } from "../db/schema";
import { PULL_VINDICATES } from "./report-credit";

describe("PULL_VINDICATES", () => {
  it("bears out the reports that claim a problem with the question", () => {
    expect(PULL_VINDICATES.bad_clue).toBe(true);
    expect(PULL_VINDICATES.wrong_answer).toBe(true);
    expect(PULL_VINDICATES.inappropriate).toBe(true);
  });

  it("does not bear out 'my answer was valid too': withdrawing the question says nothing about that", () => {
    expect(PULL_VINDICATES.alt_answer_valid).toBe(false);
  });

  it("decides every report type in the schema, and nothing else", () => {
    expect(Object.keys(PULL_VINDICATES).sort()).toEqual([...reportType.enumValues].sort());
  });

  it("only ever holds true or false", () => {
    for (const [type, value] of Object.entries(PULL_VINDICATES)) {
      expect(typeof value, type).toBe("boolean");
    }
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(PULL_VINDICATES)).toBe(true);
  });
});
