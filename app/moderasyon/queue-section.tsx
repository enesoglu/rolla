import Link from "next/link";

import { REPORT_TYPES, type ReportType } from "../../lib/moderation-types";
import type { QueueGroup, QueueReport } from "../../lib/queue-grouping";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { formatDateTime, formatLetter, REPORT_TYPE_LABELS } from "./labels";

function renderReport(report: QueueReport) {
  return (
    <li
      key={report.reportId}
      className="flex flex-col gap-xs rounded-sm border border-border bg-background p-sm text-sm"
    >
      <span className="font-bold">{REPORT_TYPE_LABELS[report.type]}</span>

      {report.note ? <span className="whitespace-pre-wrap">{report.note}</span> : null}

      {report.userTypedAnswer ? (
        <span>
          Oyuncunun yazdığı: <strong>{report.userTypedAnswer}</strong>
        </span>
      ) : null}

      <span className="text-muted">
        Şikâyetçi güveni: {report.weightAtReport.toFixed(2)} · {formatDateTime(report.createdAt)}
      </span>
    </li>
  );
}

function renderGroup(group: QueueGroup) {
  return (
    <article
      key={group.questionId}
      className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md"
    >
      <header className="flex items-baseline gap-sm">
        <strong className="text-xl">{formatLetter(group.letter)}</strong>
        <span>{group.clue}</span>
      </header>

      <p className="text-sm">
        Kanonik cevap: <strong>{group.canonicalAnswer ?? "—"}</strong>
      </p>

      <ul className="flex flex-col gap-xs">{group.reports.map(renderReport)}</ul>
    </article>
  );
}

/** One link per report type plus "all"; the active one is marked. */
function renderFilter(activeType: ReportType | null) {
  const items: { type: ReportType | null; label: string; href: string }[] = [
    { type: null, label: "Tümü", href: "/moderasyon" },
    ...REPORT_TYPES.map((type) => ({
      type,
      label: REPORT_TYPE_LABELS[type],
      href: `/moderasyon?tur=${type}`,
    })),
  ];

  return (
    <nav aria-label="Şikâyet türüne göre filtrele" className="flex flex-wrap gap-sm">
      {items.map((item) => {
        const active = item.type === activeType;
        return (
          <Link
            key={item.type ?? "all"}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`${TOUCH_TARGET_CLASS} inline-flex items-center rounded-md border px-md text-sm ${
              active ? "border-accent bg-accent text-accent-foreground" : "border-border"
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
    <section aria-labelledby="queue-heading" className="flex flex-col gap-md">
      <h2 id="queue-heading" className="text-xl font-bold">
        Şikâyet kuyruğu
      </h2>

      {renderFilter(activeType)}

      {groups.length === 0 ? (
        <p className="text-sm text-muted">
          {activeType ? "Bu türde bekleyen şikâyet yok." : "Bekleyen şikâyet yok."}
        </p>
      ) : (
        groups.map(renderGroup)
      )}
    </section>
  );
}
