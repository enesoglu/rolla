/** Turkish UI text and display formatting for the moderation panel. */
import type { TriageReason } from "../../lib/triage-rules";
import type {
  AnswerOrigin,
  QuestionStatus,
  ReportStatus,
  ReportType,
  RevisionType,
} from "../../lib/moderation-types";
import { upperCase, type Locale } from "../../lib/texts";

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  wrong_answer: "Kabul edilen cevap tanımla uyuşmuyor",
  bad_clue: "Bozuk ya da anlaşılmaz ipucu",
  alt_answer_valid: "Benim cevabım da geçerli",
  inappropriate: "Uygunsuz içerik",
};

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  pending: "Bekliyor",
  applied: "Uygulandı",
  rejected: "Reddedildi",
  reverted: "Geri alındı",
};

export const QUESTION_STATUS_LABELS: Record<QuestionStatus, string> = {
  draft: "Taslak",
  active: "Yayında",
  quarantined: "Karantinada",
  retired: "Emekli",
};

export const ANSWER_ORIGIN_LABELS: Record<AnswerOrigin, string> = {
  seed: "ilk üretim",
  moderator: "moderatör",
  consensus: "konsensüs",
};

export const REVISION_TYPE_LABELS: Record<RevisionType, string> = {
  answer_added: "Cevap eklendi",
  answer_removed: "Cevap silindi",
  clue_edited: "İpucu düzenlendi",
  difficulty_changed: "Zorluk değişti",
  status_changed: "Durum değişti",
};

/** The part of a triage row each reason's sentence quotes its numbers from. */
export type TriageReasonFacts = {
  shown: number;
  correct: number;
  instantPass: number;
  /** The hot answer as its display text: typed when a player did, stored otherwise. */
  hotRejected: { displayText: string; count: number } | null;
  brokenVerdicts: number;
};

/** One plain sentence per reason, with the numbers that put the question on the list. */
export function describeTriageReason(
  reason: TriageReason,
  facts: TriageReasonFacts,
): string {
  switch (reason) {
    case "low_correct_rate":
      return `${facts.shown} oyunda ${facts.correct} doğru`;
    case "high_instant_pass":
      return `${facts.shown} oyunda ${facts.instantPass} anında pas`;
    case "hot_rejected_answer":
      return facts.hotRejected
        ? `“${facts.hotRejected.displayText}” cevabı ${facts.hotRejected.count} kez reddedildi`
        : "Bir cevap sık sık reddedildi";
    case "broken_verdicts":
      return `${facts.brokenVerdicts} üye “hatalı” dedi`;
  }
}

/** Short wording of a report type, for the one-line summary of a question's reports. */
export const REPORT_TYPE_SHORT_LABELS: Record<ReportType, string> = {
  wrong_answer: "cevap tanımla uyuşmuyor",
  bad_clue: "ipucu bozuk",
  alt_answer_valid: "başka cevap geçerli",
  inappropriate: "uygunsuz içerik",
};

type SummarizedReport = { type: ReportType; userTypedAnswer: string | null };

/**
 * What the players reported about one question, in a few short sentences:
 * "3 oyuncu “kütüphane” yazdı" for a valid-answer report that carries the typed
 * answer (spellings that differ only in case count as one), "2 bildirim: ipucu
 * bozuk" for every other report, grouped by type.
 */
export function summarizeReports(
  reports: readonly SummarizedReport[],
): string[] {
  const typed = new Map<string, { text: string; count: number }>();
  const byType = new Map<ReportType, number>();

  for (const report of reports) {
    const text = report.userTypedAnswer?.trim() ?? "";
    if (report.type === "alt_answer_valid" && text !== "") {
      const key = text.toLocaleLowerCase("tr-TR");
      const entry = typed.get(key) ?? { text, count: 0 };
      entry.count += 1;
      typed.set(key, entry);
    } else {
      byType.set(report.type, (byType.get(report.type) ?? 0) + 1);
    }
  }

  return [
    ...[...typed.values()].map(
      ({ text, count }) => `${count} oyuncu “${text}” yazdı`,
    ),
    ...[...byType].map(
      ([type, count]) => `${count} bildirim: ${REPORT_TYPE_SHORT_LABELS[type]}`,
    ),
  ];
}

/** A whole-number percentage, "—" when there is nothing to divide by. */
export function formatPercent(part: number, whole: number): string {
  return whole > 0 ? `%${Math.round((part / whole) * 100)}` : "—";
}

/** Turkish "i" → "İ", English "i" → "I": the capital follows the question's own pool. */
export function formatLetter(letter: string, locale: Locale): string {
  return upperCase(letter, locale);
}

/**
 * Pinned to Istanbul time: the server may run in UTC, and the moderators are
 * not.
 */
const dateTimeFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date);
}
