/** What the moderator is told after a resolve request. Turkish, because it is UI text. */
import { rateLimitedMessage } from "../../lib/resolve-answer";
import type { SubmitResolveResult } from "../../lib/submit-resolve";
import { QUESTION_STATUS_LABELS } from "./labels";

export type ResolveMessage = {
  /** "done" and "notice" are answers from the server; "error" means the request did not get one. */
  kind: "done" | "notice" | "error";
  text: string;
};

export function resolveMessage(result: SubmitResolveResult): ResolveMessage {
  if (result.ok) {
    switch (result.response.status) {
      case "resolved": {
        const { closedReportIds, answerText } = result.response;
        if (closedReportIds) {
          return {
            kind: "done",
            text: `Soru çekildi. ${closedReportIds.length} şikâyet sonuçlandırıldı.`,
          };
        }
        if (answerText) {
          return {
            kind: "done",
            text: `“${answerText}” kabul edilen cevaplara eklendi ve şikâyet sonuçlandırıldı.`,
          };
        }
        return { kind: "done", text: "Şikâyet sonuçlandırıldı." };
      }
      case "close_count_changed": {
        const { closeCount } = result.response;
        return {
          kind: "notice",
          text: `Bu arada bekleyen şikâyet sayısı değişti${
            closeCount !== undefined ? ` (şimdi ${closeCount})` : ""
          }. Hiçbir şikâyet sonuçlanmadı; sayfa yenilendi, sayıyı kontrol edip tekrar dene.`,
        };
      }
      case "already_accepted":
        return {
          kind: "notice",
          text: "Bu cevap zaten kabul ediliyor. Şikâyet açık kaldı: Reddet ya da Soruyu çek ile sonuçlandırabilirsin.",
        };
      case "no_typed_answer":
        return {
          kind: "notice",
          text: "Bu şikâyette eklenebilecek, oyuncunun yazdığı bir cevap yok. Şikâyet açık kaldı.",
        };
      case "unknown_rejected_answer":
        return {
          kind: "notice",
          text: "Bu cevap reddedilen cevaplar listesinde yok. Sayfayı yenileyip tekrar dene. Şikâyet açık kaldı.",
        };
      case "already_resolved":
        return { kind: "notice", text: "Bu şikâyet zaten sonuçlandırılmış." };
      case "already_in_status": {
        const current = result.response.currentStatus;
        const name = current ? `“${QUESTION_STATUS_LABELS[current]}”` : "istenen";
        return {
          kind: "notice",
          text: `Soru zaten ${name} durumunda; değişecek bir şey yok. Şikâyet açık kaldı: Reddet ya da başka bir eylemle sonuçlandırabilirsin.`,
        };
      }
    }
  }

  if (!result.ok) {
    // The pace limit is the one refusal that names a wait: the seconds came
    // with the 429's Retry-After. Same sentence the player sees, one source
    // (lib/resolve-answer.ts rateLimitedMessage).
    if (result.retryAfterSeconds !== undefined) {
      return { kind: "error", text: rateLimitedMessage(result.retryAfterSeconds) };
    }
    if (result.reason === "http" && (result.status === 401 || result.status === 403)) {
      return { kind: "error", text: "Bu işlem için yetkin yok ya da oturumun kapanmış." };
    }
    if (result.reason === "http" && result.status === 404) {
      return { kind: "error", text: "Şikâyet bulunamadı." };
    }
    if (result.reason === "timeout" || result.reason === "network") {
      return {
        kind: "error",
        text: "Bağlantı kurulamadı ya da istek zaman aşımına uğradı. Tekrar dene.",
      };
    }
  }

  return { kind: "error", text: "İşlem tamamlanamadı. Tekrar dene." };
}
