import { describe, expect, it } from "vitest";

import type { QuestionDetail } from "../../../../lib/moderation-question";
import { findAll, textOf } from "../../../../tests/support/element-tree";
import { QuestionDetailView } from "./question-detail";

const detail: QuestionDetail = {
  question: { id: 9, letter: "i", clue: "Soğuk mevsim", status: "active", difficulty: 2 },
  answers: [
    { id: 1, answerText: "ilkbahar", isCanonical: true, origin: "seed" },
    { id: 2, answerText: "bahar", isCanonical: false, origin: "moderator" },
  ],
  stats: { shown: 40, correct: 25, wrong: 9, passed: 6, instantPass: 3 },
  topRejected: [
    { normalizedAnswer: "yaz", displayText: "Yaz", count: 12 },
    { normalizedAnswer: "kis", displayText: "kis", count: 6 },
  ],
  reports: [
    {
      reportId: 2,
      type: "alt_answer_valid",
      status: "pending",
      note: null,
      userTypedAnswer: "bahar",
      weightAtReport: 0.75,
      createdAt: new Date(Date.UTC(2026, 8, 19, 12, 0)),
      resolvedAt: null,
    },
    {
      reportId: 1,
      type: "bad_clue",
      status: "applied",
      note: "unclear",
      userTypedAnswer: null,
      weightAtReport: 0.5,
      createdAt: new Date(Date.UTC(2026, 8, 18, 12, 0)),
      resolvedAt: new Date(Date.UTC(2026, 8, 19, 9, 0)),
    },
  ],
  reportCounts: { pending: 1, applied: 1, rejected: 0, reverted: 0 },
};

const empty: QuestionDetail = {
  ...detail,
  answers: [],
  stats: { shown: 0, correct: 0, wrong: 0, passed: 0, instantPass: 0 },
  topRejected: [],
  reports: [],
  reportCounts: { pending: 0, applied: 0, rejected: 0, reverted: 0 },
};

describe("QuestionDetailView", () => {
  it("shows the clue with the Turkish uppercase letter, the status and the difficulty", () => {
    const text = textOf(QuestionDetailView({ detail }));

    expect(text).toContain("İ");
    expect(text).toContain("Soğuk mevsim");
    expect(text).toContain("Yayında");
    expect(text).toContain("Zorluk: 2");
  });

  it("lists every accepted answer and flags only the canonical one", () => {
    const tree = QuestionDetailView({ detail });
    const text = textOf(tree);

    expect(text).toContain("ilkbahar");
    expect(text).toContain("bahar");
    expect(text).toContain("moderatör");
    const badges = findAll(tree, (el) => textOf(el) === "kanonik");
    expect(badges).toHaveLength(1);
  });

  it("shows every telemetry counter", () => {
    const tree = QuestionDetailView({ detail });
    const counters = findAll(tree, (el) => el.type === "div" && findAll(el, (c) => c.type === "dt").length === 1)
      .map((el) => [textOf(findAll(el, (c) => c.type === "dt")[0]), textOf(findAll(el, (c) => c.type === "dd")[0])]);

    expect(counters).toEqual([
      ["Gösterilme", "40"],
      ["Doğru", "25"],
      ["Yanlış", "9"],
      ["Pas", "6"],
      ["Anında pas", "3"],
    ]);
  });

  it("shows the most repeated wrong answers with their counts, and the normalized form when it differs", () => {
    const text = textOf(QuestionDetailView({ detail }));

    expect(text).toContain("Yaz");
    expect(text).toContain("(yaz)");
    expect(text).toContain("12 kez");
    // "kis" is shown as typed and normalized alike: no duplicate in parentheses.
    expect(text).toContain("6 kez");
    expect(text).not.toContain("(kis)");
  });

  it("shows every report with its status, and the report counts by status", () => {
    const text = textOf(QuestionDetailView({ detail }));

    expect(text).toContain("Benim cevabım da geçerli · Bekliyor");
    expect(text).toContain("Bozuk ya da anlaşılmaz ipucu · Uygulandı");
    expect(text).toContain("unclear");
    expect(text).toContain("Bekliyor 1 · Uygulandı 1 · Reddedildi 0 · Geri alındı 0");
    expect(text).toContain("Sonuçlandı:");
  });

  it("links back to the queue", () => {
    const back = findAll(QuestionDetailView({ detail }), (el) => el.props.href === "/moderasyon");

    expect(back).toHaveLength(1);
  });

  it("says so when there is nothing to list", () => {
    const text = textOf(QuestionDetailView({ detail: empty }));

    expect(text).toContain("Kabul edilen cevap yok.");
    expect(text).toContain("Reddedilen cevap kaydı yok.");
    expect(text).toContain("Bu soruya şikâyet yok.");
  });
});
