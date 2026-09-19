import Link from "next/link";

import type { TriageThresholds } from "../../lib/moderation-thresholds";
import type { TriageRow } from "../../lib/moderation-triage";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { formatLetter, formatPercent, TRIAGE_REASON_LABELS } from "./labels";

function renderRow(row: TriageRow) {
  return (
    <li
      key={row.questionId}
      className="flex flex-col gap-xs rounded-md border border-border bg-surface p-md text-sm"
    >
      <header className="flex items-baseline gap-sm">
        <strong className="text-xl">{formatLetter(row.letter)}</strong>
        <span>{row.clue}</span>
      </header>

      <p>
        Gösterilme: <strong>{row.shown}</strong> · Zorluk: {row.difficulty} · Doğru: {row.correct} (
        {formatPercent(row.correct, row.shown)}) · Anında pas: {row.instantPass} (
        {formatPercent(row.instantPass, row.shown)})
      </p>

      <ul className="flex flex-col gap-xs">
        {row.reasons.map((reason) => (
          <li key={reason} className="text-danger">
            {TRIAGE_REASON_LABELS[reason]}
            {reason === "hot_rejected_answer" && row.hotRejected
              ? `: “${row.hotRejected.normalizedAnswer}” (${row.hotRejected.count} kez)`
              : ""}
          </li>
        ))}
      </ul>

      <Link
        href={`/moderasyon/soru/${row.questionId}`}
        className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm underline`}
      >
        Soruyu incele
      </Link>
    </li>
  );
}

const percent = (rate: number) => `%${Math.round(rate * 100)}`;

/**
 * Questions worth a look even when nobody reported them. The explanation quotes
 * the thresholds it was given, so what the page says is always what the list
 * did. Hook-free: rendered on the server, walked in tests without a DOM.
 */
export function TriageSection({
  rows,
  thresholds,
}: {
  rows: TriageRow[];
  thresholds: Readonly<TriageThresholds>;
}) {
  return (
    <section aria-labelledby="triage-heading" className="flex flex-col gap-md">
      <h2 id="triage-heading" className="text-xl font-bold">
        Şüpheli sorular
      </h2>

      <p className="text-sm text-muted">
        Şikâyet olmasa da bakmaya değer sorular: en az {thresholds.minShown} kez gösterilip doğru
        bilme oranı {percent(thresholds.lowCorrectRate)} altında kalanlar, anında pas oranı{" "}
        {percent(thresholds.highInstantPassRate)} ve üzeri olanlar, ya da bir reddedilen cevabı{" "}
        {thresholds.hotRejectedCount} veya daha çok kez yazılanlar. Küçük örneklemler gürültülüdür:
        gösterilme sayısı yüksek satırlar üstte.
      </p>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">Şu an şüpheli soru yok.</p>
      ) : (
        <ul className="flex flex-col gap-sm">{rows.map(renderRow)}</ul>
      )}
    </section>
  );
}
