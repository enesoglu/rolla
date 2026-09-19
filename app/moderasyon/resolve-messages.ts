/** What the moderator is told after a resolve request. Turkish, because it is UI text. */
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
        const closed = result.response.closedReportIds;
        return {
          kind: "done",
          text: closed
            ? `Soru çekildi. ${closed.length} şikâyet sonuçlandırıldı.`
            : "Şikâyet sonuçlandırıldı.",
        };
      }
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
