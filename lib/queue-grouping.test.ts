import { describe, expect, it } from "vitest";

import {
  groupQueue,
  type AcceptedAnswerRow,
  type QueueRow,
} from "./queue-grouping";

let nextId = 1;

function row(overrides: Partial<QueueRow> & { minutesAgo?: number } = {}): QueueRow {
  const { minutesAgo = 0, ...rest } = overrides;
  return {
    reportId: nextId++,
    questionId: 1,
    locale: "tr", letter: "a",
    clue: "test clue",
    type: "alt_answer_valid",
    note: null,
    userTypedAnswer: null,
    weightAtReport: 0.5,
    createdAt: new Date(Date.UTC(2026, 8, 19, 12, 0) - minutesAgo * 60_000),
    ...rest,
  };
}

const canonical = (questionId: number, answerText: string): AcceptedAnswerRow => ({
  questionId,
  answerText,
  isCanonical: true,
});

describe("groupQueue", () => {
  it("returns an empty queue for no rows", () => {
    expect(groupQueue([], [])).toEqual([]);
  });

  it("groups reports by question", () => {
    const groups = groupQueue(
      [
        row({ questionId: 1, letter: "a" }),
        row({ questionId: 2, letter: "b" }),
        row({ questionId: 1, letter: "a", type: "bad_clue" }),
      ],
      [],
    );

    expect(groups.map((g) => [g.questionId, g.reports.length])).toEqual(
      expect.arrayContaining([
        [1, 2],
        [2, 1],
      ]),
    );
    expect(groups).toHaveLength(2);
  });

  it("puts the question with the newest report first", () => {
    const groups = groupQueue(
      [
        row({ questionId: 1, minutesAgo: 30 }),
        row({ questionId: 2, minutesAgo: 5 }),
        row({ questionId: 3, minutesAgo: 60 }),
      ],
      [],
    );

    expect(groups.map((g) => g.questionId)).toEqual([2, 1, 3]);
  });

  it("ranks a group by its newest report, not its oldest", () => {
    const groups = groupQueue(
      [
        row({ questionId: 1, minutesAgo: 120 }),
        row({ questionId: 1, minutesAgo: 1 }),
        row({ questionId: 2, minutesAgo: 10 }),
      ],
      [],
    );

    expect(groups.map((g) => g.questionId)).toEqual([1, 2]);
  });

  it("lists the reports inside a group newest first", () => {
    const [group] = groupQueue(
      [
        row({ reportId: 10, minutesAgo: 30 }),
        row({ reportId: 11, minutesAgo: 5 }),
        row({ reportId: 12, minutesAgo: 60 }),
      ],
      [],
    );

    expect(group.reports.map((r) => r.reportId)).toEqual([11, 10, 12]);
  });

  it("breaks a timestamp tie between groups by Turkish alphabet order, not code point order", () => {
    const groups = groupQueue(
      [
        row({ questionId: 1, letter: "d" }),
        row({ questionId: 2, letter: "ç" }),
        row({ questionId: 3, letter: "c" }),
        row({ questionId: 4, letter: "z" }),
      ],
      [],
    );

    // Code point order would put "ç" after "z".
    expect(groups.map((g) => g.letter)).toEqual(["c", "ç", "d", "z"]);
  });

  it("carries the question's letter and clue onto the group", () => {
    const [group] = groupQueue([row({ questionId: 7, letter: "ş", clue: "a clue" })], []);

    expect(group).toMatchObject({ questionId: 7, letter: "ş", clue: "a clue" });
  });

  it("keeps the report fields the panel shows", () => {
    const [group] = groupQueue(
      [
        row({
          reportId: 42,
          type: "bad_clue",
          note: "unclear",
          userTypedAnswer: "cekic",
          weightAtReport: 0.75,
        }),
      ],
      [],
    );

    expect(group.reports).toEqual([
      expect.objectContaining({
        reportId: 42,
        type: "bad_clue",
        note: "unclear",
        userTypedAnswer: "cekic",
        weightAtReport: 0.75,
      }),
    ]);
  });

  it("shows the canonical answer of each question", () => {
    const groups = groupQueue(
      [row({ questionId: 1, minutesAgo: 1 }), row({ questionId: 2, minutesAgo: 2 })],
      [
        canonical(1, "çekiç"),
        { questionId: 1, answerText: "çekic", isCanonical: false },
        canonical(2, "zeytin"),
      ],
    );

    expect(groups.map((g) => g.canonicalAnswer)).toEqual(["çekiç", "zeytin"]);
  });

  it("falls back to the first accepted answer when none is flagged canonical, and to null when there are none", () => {
    const groups = groupQueue(
      [row({ questionId: 1, minutesAgo: 1 }), row({ questionId: 2, minutesAgo: 2 })],
      [{ questionId: 1, answerText: "first", isCanonical: false }],
    );

    expect(groups.map((g) => g.canonicalAnswer)).toEqual(["first", null]);
  });
});
