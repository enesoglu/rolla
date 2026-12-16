import Link from "next/link";

import type { TriageThresholds } from "../../lib/moderation-thresholds";
import type { TriageRow } from "../../lib/moderation-triage";
import { describeTriageReason } from "./labels";
import { QuestionRow, ROW_LINK_CLASS } from "./question-row";

function renderRow(row: TriageRow) {
  return QuestionRow({
    questionId: row.questionId,
    letter: row.letter,
    clue: row.clue,
    children: (
      <>
        {row.reasons.map((reason) => (
          <p key={reason} className="text-sm break-words text-danger">
            {describeTriageReason(reason, row)}
          </p>
        ))}

        <Link
          href={`/moderation/questions/${row.questionId}`}
          className={ROW_LINK_CLASS}
        >
          İncele
        </Link>
      </>
    ),
  });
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
    <section
      aria-labelledby="triage-heading"
      className="flex min-w-0 flex-col gap-md"
    >
      <h2 id="triage-heading" className="text-2xl">
        Şüpheli sorular
      </h2>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">Şu an şüpheli soru yok.</p>
      ) : (
        <ul className="flex flex-col">{rows.map(renderRow)}</ul>
      )}

      <p className="border-t border-border pt-md text-sm text-muted">
        En az {thresholds.minShown} kez gösterilen sorularda doğru oranı{" "}
        {percent(thresholds.lowCorrectRate)} altındaysa ya da anında pas oranı{" "}
        {percent(thresholds.highInstantPassRate)} ve üzeriyse listelenir. Bir
        reddedilen cevap {thresholds.hotRejectedCount} veya daha çok kez
        yazıldıysa ya da /review’de en az {thresholds.brokenVerdicts} üye
        “hatalı” dediyse, tek başına yeter.
      </p>
    </section>
  );
}
