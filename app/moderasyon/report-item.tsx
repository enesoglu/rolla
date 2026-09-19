import type { ReactNode } from "react";

import type { ReportStatus, ReportType } from "../../lib/moderation-types";
import { formatDateTime, REPORT_STATUS_LABELS, REPORT_TYPE_LABELS } from "./labels";

export type ReportItemData = {
  reportId: number;
  type: ReportType;
  note: string | null;
  userTypedAnswer: string | null;
  weightAtReport: number;
  createdAt: Date;
  /** Shown only where a report's outcome matters (the question detail). */
  status?: ReportStatus;
  resolvedAt?: Date | null;
};

/**
 * One report, as a list item. Shared by the queue and the question detail.
 * `actions` (the detail's resolve buttons) goes below the report. Call it
 * from a lambda, never as `.map(renderReportItem)`: map would pass the index
 * in as `actions`.
 */
export function renderReportItem(report: ReportItemData, actions?: ReactNode) {
  return (
    <li
      key={report.reportId}
      className="flex flex-col gap-xs rounded-sm border border-border bg-background p-sm text-sm"
    >
      <span className="font-bold">
        {REPORT_TYPE_LABELS[report.type]}
        {report.status ? ` · ${REPORT_STATUS_LABELS[report.status]}` : ""}
      </span>

      {report.note ? <span className="whitespace-pre-wrap">{report.note}</span> : null}

      {report.userTypedAnswer ? (
        <span>
          Oyuncunun yazdığı: <strong>{report.userTypedAnswer}</strong>
        </span>
      ) : null}

      <span className="text-muted">
        Şikâyetçi güveni: {report.weightAtReport.toFixed(2)} · {formatDateTime(report.createdAt)}
        {report.resolvedAt ? ` · Sonuçlandı: ${formatDateTime(report.resolvedAt)}` : ""}
      </span>

      {actions}
    </li>
  );
}
