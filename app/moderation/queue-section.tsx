import Link from "next/link";

import { REPORT_TYPES, type ReportType } from "../../lib/moderation-types";
import type { QueueGroup } from "../../lib/queue-grouping";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { REPORT_TYPE_LABELS, summarizeReports } from "./labels";
import { QuestionRow, ROW_LINK_CLASS } from "./question-row";

function renderGroup(group: QueueGroup) {
  return QuestionRow({
    questionId: group.questionId,
    letter: group.letter,
    clue: group.clue,
    children: (
      <>
        <p className="text-sm break-words">
          Cevap: <strong>{group.canonicalAnswer ?? "—"}</strong>
        </p>

        {summarizeReports(group.reports).map((sentence) => (
          <p key={sentence} className="text-sm break-words text-muted">
            {sentence}
          </p>
        ))}

        <Link
          href={`/moderation/questions/${group.questionId}`}
          className={ROW_LINK_CLASS}
        >
          İncele
        </Link>
      </>
    ),
  });
}

/** One link per report type plus "all"; the active one is marked. */
function renderFilter(activeType: ReportType | null) {
  const items: { type: ReportType | null; label: string; href: string }[] = [
    { type: null, label: "Tümü", href: "/moderation" },
    ...REPORT_TYPES.map((type) => ({
      type,
      label: REPORT_TYPE_LABELS[type],
      href: `/moderation?type=${type}`,
    })),
  ];

  return (
    <nav
      aria-label="Şikâyet türüne göre filtrele"
      className="flex flex-wrap gap-sm"
    >
      {items.map((item) => {
        const active = item.type === activeType;
        return (
          <Link
            key={item.type ?? "all"}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`${TOUCH_TARGET_CLASS} inline-flex items-center rounded-plate border px-md py-xs text-sm ${
              active
                ? "border-cobalt bg-cobalt font-bold text-enamel"
                : "border-border font-semibold text-accent"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Pending reports grouped by question, with the type filter. Deliberately
 * hook-free: it can be rendered on the server and walked in tests without a
 * DOM.
 */
export function QueueSection({
  groups,
  activeType = null,
}: {
  groups: QueueGroup[];
  /** The report type the queue is filtered to; null for all. */
  activeType?: ReportType | null;
}) {
  return (
    <section
      aria-labelledby="queue-heading"
      className="flex min-w-0 flex-col gap-md"
    >
      <h2 id="queue-heading" className="text-2xl">
        {groups.length} soru bekliyor
      </h2>

      {renderFilter(activeType)}

      {groups.length === 0 ? (
        <p className="text-sm text-muted">
          {activeType
            ? "Bu türde bekleyen şikâyet yok."
            : "Bekleyen şikâyet yok."}
        </p>
      ) : (
        <ul className="flex flex-col">{groups.map(renderGroup)}</ul>
      )}
    </section>
  );
}
