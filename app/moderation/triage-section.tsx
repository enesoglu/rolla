import Link from "next/link";

import type { TriageThresholds } from "../../lib/moderation-thresholds";
import type { TriageRow } from "../../lib/moderation-triage";
import { describeTriageReason } from "./labels";
import { QuestionRow, ROW_LINK_CLASS } from "./question-row";

function renderRow(row: TriageRow) {
  return QuestionRow({
    questionId: row.questionId,
    locale: row.locale,
    letter: row.letter,
    clue: row.clue,
    meta: (
      <>
        {row.reasons.map((reason) => (
          <p key={reason} className="break-words text-[15px] text-ink">
            {describeTriageReason(reason, row)}
          </p>
        ))}
      </>
    ),
    action: (
      <Link
        href={`/moderation/questions/${row.questionId}`}
        className={ROW_LINK_CLASS}
      >
        İncele
      </Link>
    ),
  });
}

const percent = (rate: number) => `%${Math.round(rate * 100)}`;

/**
 * Questions worth a look even when nobody reported them.
 * The explanation quotes the thresholds it was given, so what the page says is
 * always what the list did. Hook-free: rendered on the server, walked in tests
 * without a DOM.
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
      className="flex w-full min-w-0 flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="triage-heading"
          className="text-[22px] font-extrabold tracking-[-0.02em] text-ink lg:text-[24px]"
        >
          Şüpheli sorular
        </h2>
        <p className="text-[15px] text-quiet">
          Oyun sonuçları, sık reddedilen cevaplar veya üye değerlendirmeleri nedeniyle incelenecek sorular.
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="border-t border-line py-6 text-[15px] text-quiet">
          Şu an şüpheli soru yok.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {rows.map(renderRow)}
        </ul>
      )}

      <p className="max-w-[65ch] pt-1 text-[14px] leading-[1.45] text-quiet">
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
