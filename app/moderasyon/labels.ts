/** Turkish UI text and display formatting for the moderation panel. */
import type { ReportType } from "../../lib/moderation-types";

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  wrong_answer: "Kabul edilen cevap tanımla uyuşmuyor",
  bad_clue: "Bozuk ya da anlaşılmaz ipucu",
  alt_answer_valid: "Benim cevabım da geçerli",
  inappropriate: "Uygunsuz içerik",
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
