import { describe, expect, it } from "vitest";

import { REPORT_TYPES } from "../../lib/moderation-types";
import type { QueueGroup } from "../../lib/queue-grouping";
import { findAll, textOf } from "../../tests/support/element-tree";
import { REPORT_TYPE_LABELS } from "./labels";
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

  it("links each question to its detail screen", () => {
    const tree = QueueSection({ groups: [group] });

    const detailLinks = findAll(tree, (el) => el.props.href === "/moderasyon/soru/5");
    expect(detailLinks).toHaveLength(1);
    expect(textOf(detailLinks[0])).toBe("Soruyu incele");
  });

  it("has no resolve actions in the queue, and nothing stray after each report", () => {
    const tree = QueueSection({ groups: [group] });

    expect(findAll(tree, (el) => el.type === "button")).toEqual([]);

    // A report's `actions` slot stays empty here. `.map(renderReportItem)` would put the array
    // index in it, and React would print a stray 0 or 1 under each report.
    const items = findAll(tree, (el) => el.type === "li");
    expect(items).toHaveLength(group.reports.length);
    for (const item of items) {
      const children = item.props.children as unknown[];
      expect(children[children.length - 1]).toBeUndefined();
    }
  });

  it("says so when there is nothing to review", () => {
    expect(textOf(QueueSection({ groups: [] }))).toContain("Bekleyen şikâyet yok.");
  });

  it("says so when the filter leaves nothing to review", () => {
    expect(textOf(QueueSection({ groups: [], activeType: "bad_clue" }))).toContain(
      "Bu türde bekleyen şikâyet yok.",
    );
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

describe("QueueSection — type filter", () => {
  const links = (activeType?: (typeof REPORT_TYPES)[number]) =>
    findAll(QueueSection({ groups: [], activeType }), (el) => typeof el.props.href === "string");

  it("links to 'all' and to every report type", () => {
    expect(links().map((el) => el.props.href)).toEqual([
      "/moderasyon",
      ...REPORT_TYPES.map((type) => `/moderasyon?tur=${type}`),
    ]);
    expect(links().map((el) => textOf(el))).toEqual([
      "Tümü",
      ...REPORT_TYPES.map((type) => REPORT_TYPE_LABELS[type]),
    ]);
  });

  it("marks 'all' as current when no type is selected", () => {
    const current = links().filter((el) => el.props["aria-current"] === "page");

    expect(current.map((el) => el.props.href)).toEqual(["/moderasyon"]);
  });

  it("marks only the selected type as current", () => {
    const current = links("bad_clue").filter((el) => el.props["aria-current"] === "page");

    expect(current.map((el) => el.props.href)).toEqual(["/moderasyon?tur=bad_clue"]);
  });
});
