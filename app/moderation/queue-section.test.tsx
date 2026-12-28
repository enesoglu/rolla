import { describe, expect, it } from "vitest";

import { REPORT_TYPES } from "../../lib/moderation-types";
import type { QueueGroup } from "../../lib/queue-grouping";
import { findAll, textOf } from "../../tests/support/element-tree";
import { QUEUE_FILTER_LABELS, QUEUE_FILTER_ORDER, QueueSection } from "./queue-section";

const group: QueueGroup = {
  questionId: 5,
  locale: "tr", letter: "i",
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
    const tree = QueueSection({ groups: [group] });
    const text = textOf(tree);

    const plates = findAll(tree, (el) => el.props["data-state"] === "idle", { expand: true });
    expect(plates.map((el) => textOf(el))).toEqual(["İ"]);
    expect(findAll(tree, (el) => el.props.className === "sr-only").map((el) => textOf(el))).toEqual([
      "İ harfi",
    ]);
    expect(text).toContain("Soğuk mevsim");
    expect(text).toContain("ilkbahar");
  });

  it("gives an English question the English capital, on the plate and for screen readers", () => {
    const tree = QueueSection({ groups: [{ ...group, locale: "en", clue: "Frozen water" }] });

    const plates = findAll(tree, (el) => el.props["data-state"] === "idle", { expand: true });
    expect(plates.map((el) => textOf(el))).toEqual(["I"]);
    expect(findAll(tree, (el) => el.props.className === "sr-only").map((el) => textOf(el))).toEqual([
      "I harfi",
    ]);
  });

  it("heads the list with the number of waiting questions", () => {
    expect(textOf(QueueSection({ groups: [group] }))).toContain("1 soru bekliyor");
    expect(textOf(QueueSection({ groups: [group, { ...group, questionId: 6 }] }))).toContain(
      "2 soru bekliyor",
    );
  });

  it("sums up what players reported in short sentences, and leaves notes to the question page", () => {
    const text = textOf(QueueSection({ groups: [group] }));

    expect(text).toContain("1 oyuncu “bahar” yazdı");
    expect(text).toContain("1 bildirim: ipucu bozuk");
    expect(text).not.toContain("the clue is confusing");
    expect(text).not.toContain("0.50");
    expect(text).not.toContain("0,50");
  });

  it("links each question to its detail screen", () => {
    const tree = QueueSection({ groups: [group] });

    const detailLinks = findAll(tree, (el) => el.props.href === "/moderation/questions/5");
    expect(detailLinks).toHaveLength(1);
    expect(textOf(detailLinks[0])).toBe("İncele");
    expect(detailLinks[0].props["aria-label"]).toBe("İncele: Soğuk mevsim");
  });

  it("makes the whole row the link on phones, and only the button on desktop", () => {
    const tree = QueueSection({ groups: [group] });

    const [link] = findAll(tree, (el) => el.props.href === "/moderation/questions/5");
    const classes = String(link.props.className).split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining(["after:absolute", "after:inset-0", "lg:after:content-none"]),
    );
    const [row] = findAll(tree, (el) => el.type === "li");
    expect(String(row.props.className).split(/\s+/)).toContain("relative");
  });

  it("has no resolve actions in the queue and one row per question", () => {
    const tree = QueueSection({ groups: [group, { ...group, questionId: 6 }] });

    expect(findAll(tree, (el) => el.type === "button")).toEqual([]);
    expect(findAll(tree, (el) => el.type === "li")).toHaveLength(2);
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
      "/moderation",
      ...QUEUE_FILTER_ORDER.map((type) => `/moderation?type=${type}`),
    ]);
    expect(links().map((el) => textOf(el))).toEqual([
      "Hepsi",
      ...QUEUE_FILTER_ORDER.map((type) => QUEUE_FILTER_LABELS[type]),
    ]);
    expect([...QUEUE_FILTER_ORDER].sort()).toEqual([...REPORT_TYPES].sort());
  });

  it("marks 'all' as current when no type is selected", () => {
    const current = links().filter((el) => el.props["aria-current"] === "page");

    expect(current.map((el) => el.props.href)).toEqual(["/moderation"]);
  });

  it("marks only the selected type as current", () => {
    const current = links("bad_clue").filter((el) => el.props["aria-current"] === "page");

    expect(current.map((el) => el.props.href)).toEqual(["/moderation?type=bad_clue"]);
  });
});
