import { describe, expect, it } from "vitest";

import type { QueueGroup } from "../../lib/queue-grouping";
import { textOf } from "../../tests/support/element-tree";
import { QueueSection } from "./queue-section";

const group: QueueGroup = {
  questionId: 5,
  letter: "i",
  clue: "Soğuk mevsim",
  canonicalAnswer: "ilkbahar",
  reports: [
    {
      reportId: 1,
      type: "bad_clue",
      note: "the clue is confusing",
      userTypedAnswer: null,
      weightAtReport: 0.5,
      createdAt: new Date(Date.UTC(2026, 8, 19, 12, 0)),
    },
    {
      reportId: 2,
      type: "alt_answer_valid",
      note: null,
      userTypedAnswer: "bahar",
      weightAtReport: 0.75,
      createdAt: new Date(Date.UTC(2026, 8, 19, 11, 0)),
    },
  ],
};

describe("QueueSection", () => {
  it("shows the letter (Turkish uppercase), clue and canonical answer of each question", () => {
    const text = textOf(QueueSection({ groups: [group] }));

    expect(text).toContain("İ");
    expect(text).toContain("Soğuk mevsim");
    expect(text).toContain("ilkbahar");
  });

  it("shows each report's type, note, typed answer and reporter weight", () => {
    const text = textOf(QueueSection({ groups: [group] }));

    expect(text).toContain("Bozuk ya da anlaşılmaz ipucu");
    expect(text).toContain("the clue is confusing");
    expect(text).toContain("Benim cevabım da geçerli");
    expect(text).toContain("bahar");
    expect(text).toContain("0.50");
    expect(text).toContain("0.75");
  });

  it("says so when there is nothing to review", () => {
    expect(textOf(QueueSection({ groups: [] }))).toContain("Bekleyen şikâyet yok.");
  });

  it("does not print a placeholder note or typed answer when a report has none", () => {
    const text = textOf(
      QueueSection({
        groups: [
          {
            ...group,
            reports: [{ ...group.reports[0], note: null, userTypedAnswer: null }],
          },
        ],
      }),
    );

    expect(text).not.toContain("Oyuncunun yazdığı");
  });
});
