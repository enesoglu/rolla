import { describe, expect, it } from "vitest";

import type { QuestionDetail } from "../../../../lib/moderation-question";
import { findAll, textOf } from "../../../../tests/support/element-tree";
import { QuestionDetailView } from "./question-detail";
import { ReportActions } from "./report-actions";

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
  revisions: [
    {
      id: 20,
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      reason: null,
      sourceReportIds: [1, 2],
      appliedBy: "Deniz",
      createdAt: new Date(Date.UTC(2026, 8, 19, 13, 0)),
      revertedAt: null,
    },
    {
      id: 10,
      type: "answer_added",
      before: null,
      after: { answerText: "bahar" },
      reason: "typed by three players",
      sourceReportIds: [2],
      appliedBy: null,
      createdAt: new Date(Date.UTC(2026, 8, 18, 13, 0)),
      revertedAt: new Date(Date.UTC(2026, 8, 19, 8, 0)),
    },
  ],
};

const empty: QuestionDetail = {
  ...detail,
  answers: [],
  stats: { shown: 0, correct: 0, wrong: 0, passed: 0, instantPass: 0 },
  topRejected: [],
  reports: [],
  reportCounts: { pending: 0, applied: 0, rejected: 0, reverted: 0 },
  revisions: [],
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

  it("lists the change history in the order it was given, with who and which reports", () => {
    const text = textOf(QuestionDetailView({ detail }));

    expect(text).toContain("Durum değişti");
    expect(text).toContain("Yayında → Karantinada");
    expect(text).toContain("Deniz");
    expect(text).toContain("Şikâyet: #1, #2");
    expect(text.indexOf("Durum değişti")).toBeLessThan(text.indexOf("Cevap eklendi"));
  });

  it("marks an automatic revision and a reverted one", () => {
    const text = textOf(QuestionDetailView({ detail }));

    expect(text).toContain("Otomatik");
    expect(text).toContain("Cevap eklendi · geri alındı");
    expect(text).toContain("typed by three players");
  });

  it("offers the resolve actions on pending reports only", () => {
    const actions = findAll(QuestionDetailView({ detail }), (el) => el.type === ReportActions);

    // The fixture has one pending report (#2) and one applied report (#1).
    expect(actions.map((el) => el.props.reportId)).toEqual([2]);
  });

  it("tells the actions how many pending reports pulling the question would close", () => {
    const actions = findAll(QuestionDetailView({ detail }), (el) => el.type === ReportActions);

    expect(actions.map((el) => el.props.pendingCount)).toEqual([1]);
  });

  it("gives each pending report's actions its typed answer and the question's rejected answers", () => {
    const [actions] = findAll(QuestionDetailView({ detail }), (el) => el.type === ReportActions);

    expect(actions.props.typedAnswer).toBe("bahar");
    expect(actions.props.rejectedAnswers).toEqual(detail.topRejected);
  });

  it("names the question for the confirmation the actions ask", () => {
    const [actions] = findAll(QuestionDetailView({ detail }), (el) => el.type === ReportActions);

    expect(actions.props.question).toEqual({ letter: "i", clue: "Soğuk mevsim" });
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
    expect(text).toContain("Bu soruda henüz değişiklik yok.");
  });
});
