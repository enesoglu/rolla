import type { SessionSummary } from "../../lib/session";

/**
 * Oyun sırasındaki canlı skor. Props, bitiş ekranının kullandığı
 * SessionSummary ile aynı şekilde (lib/ring.ts tallyRing üretir); metin
 * biçimi de bitiş ekranıyla aynı: "Doğru: n · Yanlış: n · Pas: n".
 */
export function ScoreLine({ correctCount, wrongCount, passCount }: SessionSummary) {
  return (
    <p>
      Doğru: {correctCount} · Yanlış: {wrongCount} · Pas: {passCount}
    </p>
  );
}
