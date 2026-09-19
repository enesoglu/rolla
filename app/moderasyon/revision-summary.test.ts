import { describe, expect, it } from "vitest";

import { describeRevision } from "./revision-summary";

describe("describeRevision", () => {
  it("summarizes a status change with Turkish status names", () => {
    expect(describeRevision("status_changed", { status: "active" }, { status: "retired" })).toBe(
      "Yayında → Emekli",
    );
  });

  it("quotes the answer that was added", () => {
    expect(describeRevision("answer_added", null, { answerText: "Çekiç" })).toBe("“Çekiç”");
  });

  it("falls back to raw JSON for a shape it does not know, instead of throwing", () => {
    expect(describeRevision("status_changed", { status: "mystery" }, { status: "active" })).toBe(
      '{"status":"mystery"} → {"status":"active"}',
    );
    expect(describeRevision("answer_added", null, { unexpected: 1 })).toBe('null → {"unexpected":1}');
    expect(describeRevision("clue_edited", { clue: "old" }, { clue: "new" })).toBe(
      '{"clue":"old"} → {"clue":"new"}',
    );
  });

  it("copes with missing before/after", () => {
    expect(describeRevision("answer_removed", undefined, undefined)).toBe("— → —");
    expect(describeRevision("status_changed", null, null)).toBe("null → null");
  });

  it("truncates very long JSON", () => {
    const summary = describeRevision("clue_edited", null, { clue: "x".repeat(500) });

    expect(summary.length).toBeLessThan(260);
    expect(summary).toContain("…");
  });
});
