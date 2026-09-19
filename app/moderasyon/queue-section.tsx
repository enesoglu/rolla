import type { QueueGroup, QueueReport } from "../../lib/queue-grouping";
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

/**
 * Pending reports grouped by question. Deliberately hook-free: it can be
 * rendered on the server and walked in tests without a DOM.
 */
export function QueueSection({ groups }: { groups: QueueGroup[] }) {
  return (
    <section aria-labelledby="queue-heading" className="flex flex-col gap-md">
      <h2 id="queue-heading" className="text-xl font-bold">
        Şikâyet kuyruğu
      </h2>

      {groups.length === 0 ? (
        <p className="text-sm text-muted">Bekleyen şikâyet yok.</p>
      ) : (
        groups.map(renderGroup)
      )}
    </section>
  );
}
