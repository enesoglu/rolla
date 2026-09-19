/** What the moderator is told after a resolve request. Turkish, because it is UI text. */
import type { SubmitResolveResult } from "./submit-resolve";

export type ResolveMessage = {
  /** "done" and "notice" are answers from the server; "error" means the request did not get one. */
  kind: "done" | "notice" | "error";
  text: string;
};

export function resolveMessage(result: SubmitResolveResult): ResolveMessage {
  if (result.ok) {
    switch (result.response.status) {
      case "resolved":
        return { kind: "done", text: "Şikâyet sonuçlandırıldı." };
      case "already_resolved":
        return { kind: "notice", text: "Bu şikâyet zaten sonuçlandırılmış." };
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
