/**
 * Plain Turkish copy and number formatters for the admin members page.
 */
import { rateLimitedMessage } from "../../../lib/resolve-answer";
import type { ManualLookQuestion } from "../../../lib/revoke-contributions";
import { formatPercent } from "../labels";
import type { RevokeOutcome } from "./revoke-flow";
import type { RevokePreviewPayload } from "./submit-revoke";

const ONES_SUFFIX: Record<number, string> = {
  1: "’i",
  2: "’si",
  3: "’ü",
  4: "’ü",
  5: "’i",
  6: "’sı",
  7: "’si",
  8: "’i",
  9: "’u",
};

const TENS_SUFFIX: Record<number, string> = {
  1: "’u",
  2: "’si",
  3: "’u",
  4: "’ı",
  5: "’si",
  6: "’ı",
  7: "’i",
  8: "’i",
  9: "’ı",
};

/** Turkish 3rd-person possessive suffix for non-negative integers ("6’sı", "4’ü", "10’u"). */
export function turkishPossessiveSuffix(n: number): string {
  const safe = Math.abs(Math.trunc(n));
  if (safe === 0) return "’ı";
  const ones = safe % 10;
  if (ones !== 0) return ONES_SUFFIX[ones];
  const tens = Math.trunc(safe / 10) % 10;
  if (tens !== 0) return TENS_SUFFIX[tens];
  if (safe % 1_000_000 === 0) return "’u";
  if (safe % 1_000 === 0) return "’i";
  return "’ü";
}

/**
 * Formats report accuracy as "21 bildirimden 6’sı (%29)", or "0 bildirim" when
 * none have been resolved yet.
 */
export function formatMemberAccuracy(reportsAccurate: number, reportsResolved: number): string {
  if (reportsResolved <= 0) return "0 bildirim";
  return (
    `${reportsResolved} bildirimden ${reportsAccurate}${turkishPossessiveSuffix(reportsAccurate)} ` +
    `(${formatPercent(reportsAccurate, reportsResolved)})`
  );
}

/** Turkish decimal comma with two fractional digits ("0,31"). */
export function formatTrustScore(trustScore: number): string {
  return trustScore.toFixed(2).replace(".", ",");
}

export function formatReviewCount(reviewCount: number): string {
  return `${reviewCount} soru`;
}

export const MANUAL_LOOK_TITLE = "İncelenecek sorular";
export const REVOKE_PROGRESS_TEXT = "Katkılar geri alınıyor…";
export const REVOKE_COUNTS_CHANGED_TEXT =
  "Sen bakarken sayılar değişti, hiçbir şey geri alınmadı. Yeni sayıları kontrol edip tekrar onayla.";

/** Accessible names carry the member, so a screen reader can tell the rows apart. */
export const revokeTriggerName = (displayName: string) => `Katkılarını geri al: ${displayName}`;

export function revokeConfirmationHeading(displayName: string): string {
  return `${displayName} adlı üyenin katkıları geri alınsın mı?`;
}

/**
 * Summarizes the five server-counted numbers before confirmation and notes that
 * the member's account stays open.
 */
export function revokeConfirmationSummary(
  preview: Pick<
    RevokePreviewPayload,
    "reportsCount" | "reviewsCount" | "changesUndone" | "changesManual" | "changesQuarantined"
  >,
): string {
  return (
    `${preview.reportsCount} bildirim ve ${preview.reviewsCount} inceleme geri alınır; ` +
    `${preview.changesUndone} soru değişikliği eski hâline döner, ` +
    `${preview.changesManual} soru değişikliği sonradan değiştiği için elle incelemeye bırakılır ` +
    `ve ${preview.changesQuarantined} soru, kalan hükümler üye konsensüsüne ulaştığı için karantinaya alınır. ` +
    `Üyenin hesabı açık kalır.`
  );
}

export type RevokeFeedback = {
  kind: "done" | "notice" | "error";
  text: string;
  manualQuestions: ManualLookQuestion[];
};

export function describeRevokeOutcome(outcome: RevokeOutcome): RevokeFeedback {
  const { displayName, result } = outcome;

  if (result.ok) {
    const value = result.value;
    if (value.status === "already_revoked") {
      return {
        kind: "notice",
        text: `${displayName} adlı üyenin katkıları zaten geri alınmış. Hiçbir şey değişmedi.`,
        manualQuestions: value.manualQuestions,
      };
    }

    return {
      kind: "done",
      text:
        `${displayName} adlı üyenin katkıları geri alındı: ` +
        `${value.reportsReverted} bildirim, ${value.reviewsReverted} inceleme ve ` +
        `${value.changesUndone} soru değişikliği geri alındı; ` +
        `${value.changesManual} soru değişikliği elle incelemeye bırakıldı. ` +
        `${value.changesQuarantined} soru, kalan hükümler üye konsensüsüne ulaştığı için karantinaya alındı.`,
      manualQuestions: value.manualQuestions,
    };
  }

  if (result.retryAfterSeconds !== undefined) {
    return {
      kind: "error",
      text: rateLimitedMessage(result.retryAfterSeconds),
      manualQuestions: [],
    };
  }
  if (result.reason === "http" && (result.status === 401 || result.status === 403)) {
    return {
      kind: "error",
      text: "Bu işlem için yönetici yetkisi gerekli ya da bu üyenin katkıları geri alınamaz.",
      manualQuestions: [],
    };
  }
  if (result.reason === "http" && result.status === 404) {
    return {
      kind: "error",
      text: "Üye bulunamadı.",
      manualQuestions: [],
    };
  }
  if (result.reason === "timeout" || result.reason === "network") {
    return {
      kind: "error",
      text: "Bağlantı kurulamadı ya da istek zaman aşımına uğradı. Tekrar dene.",
      manualQuestions: [],
    };
  }

  return {
    kind: "error",
    text: "İşlem tamamlanamadı. Tekrar dene.",
    manualQuestions: [],
  };
}
