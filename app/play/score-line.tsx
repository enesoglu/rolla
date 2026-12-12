import type { SessionSummary } from "../../lib/session";

/**
 * Oyun sırasındaki canlı skor: "6 doğru", "1 yanlış", "2 pas" biçiminde
 * orta nokta olmadan ayrı renkli sözcükler.
 */
export function ScoreLine({ correctCount, wrongCount, passCount }: SessionSummary) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-md gap-y-xs text-sm font-semibold tabular-nums">
      <span className="text-success">{correctCount} doğru</span>{" "}
      <span className="text-danger">{wrongCount} yanlış</span>{" "}
      <span className="text-warning">{passCount} pas</span>
    </p>
  );
}
