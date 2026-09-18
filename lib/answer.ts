/**
 * Cevap eşleştirme ve oyun durumu makinesi. Normalizasyon TEK KAYNAK
 * (`db/normalize.ts#normalizeAnswer`) üzerinden yapılır, burada ikinci bir
 * kopyası yazılmaz.
 */
import { normalizeAnswer } from "../db/normalize";

export type GameAnswerOutcome = "correct" | "wrong" | "passed" | "unanswered";

export function matchAnswer(
  submitted: string,
  acceptedNormalized: ReadonlySet<string>,
): boolean {
  const normalized = normalizeAnswer(submitted);
  return normalized.length > 0 && acceptedNormalized.has(normalized);
}

const END_GAME_COMMAND = normalizeAnswer("bitir");

/**
 * Cevap kutusuna "bitir" yazıp göndermek oturumu erken
 * bitirir. Cevabı gerçekten "bitir" olan bir soru varsa bu kural onu
 * gölgeler — o soru hiçbir zaman doğru cevaplanamaz; kabul edilebilir ödün.
 */
export function isEndGameCommand(rawInput: string): boolean {
  return normalizeAnswer(rawInput) === END_GAME_COMMAND;
}

/**
 * resolveOutcome'un üzerine yazmaya izin verdiği (terminal olmayan) durumlar.
 * Veritabanındaki korumalı UPDATE'ler (lib/record-answer.ts) aynı kümeyi
 * kullanır; ikisi ayrışırsa sayaç koruması sessizce bozulur, bu yüzden test
 * (answer.test.ts) ikisinin uyuştuğunu doğrular.
 */
export const OPEN_OUTCOMES = ["unanswered", "passed"] as const satisfies readonly GameAnswerOutcome[];

export type ResolveAction = { type: "pass" } | { type: "answer"; isCorrect: boolean };

export type ResolveResult =
  | { allowed: true; outcome: GameAnswerOutcome }
  | { allowed: false; outcome: GameAnswerOutcome; reason: "already_resolved" };

/**
 * unanswered|passed -> passed (pas)
 * unanswered|passed -> correct|wrong (cevap, terminal)
 * correct|wrong -> * reddedilir: aynı soruya iki kez doğru cevap verilemez.
 */
export function resolveOutcome(
  currentOutcome: GameAnswerOutcome,
  action: ResolveAction,
): ResolveResult {
  if (currentOutcome === "correct" || currentOutcome === "wrong") {
    return { allowed: false, outcome: currentOutcome, reason: "already_resolved" };
  }

  if (action.type === "pass") {
    return { allowed: true, outcome: "passed" };
  }

  return { allowed: true, outcome: action.isCorrect ? "correct" : "wrong" };
}
