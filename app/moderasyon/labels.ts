/** Turkish UI text and display formatting for the moderation panel. */
import type {
  AnswerOrigin,
  QuestionStatus,
  ReportStatus,
  ReportType,
  RevisionType,
} from "../../lib/moderation-types";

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

/** "i" → "İ": plain toUpperCase() would give a dotless "I". */
export function formatLetter(letter: string): string {
  return letter.toLocaleUpperCase("tr-TR");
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
