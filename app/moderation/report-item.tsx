import type { ReactNode } from "react";

import type { ReportStatus, ReportType } from "../../lib/moderation-types";
import { formatTrustScore } from "./members/members-copy";
import {
  formatDateTime,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
} from "./labels";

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
 * One report, as a list item: a row under a thin line, not a box. Used by the
 * question detail; `actions` (the resolve buttons) goes below the report. Call
 * it from a lambda, never as `.map(renderReportItem)`: map would pass the index
 * in as `actions`.
 */
export function renderReportItem(report: ReportItemData, actions?: ReactNode) {
  return (
    <li
      key={report.reportId}
      className="flex flex-col gap-xs border-t border-border py-md text-sm"
    >
      <p className="flex flex-wrap items-baseline gap-x-md">
        <strong className="text-base">{REPORT_TYPE_LABELS[report.type]}</strong>
        {report.status ? (
          <span className="text-muted">
            {REPORT_STATUS_LABELS[report.status]}
          </span>
        ) : null}
      </p>

      {report.note ? (
        <p className="break-words whitespace-pre-wrap">{report.note}</p>
      ) : null}

      {report.userTypedAnswer ? (
        <p className="break-words">
          Oyuncunun yazdığı: <strong>{report.userTypedAnswer}</strong>
        </p>
      ) : null}

      <p className="flex flex-wrap gap-x-md text-muted">
        <span>Şikâyetçi güveni: {formatTrustScore(report.weightAtReport)}</span>
        <span>{formatDateTime(report.createdAt)}</span>
        {report.resolvedAt ? (
          <span>Sonuçlandı: {formatDateTime(report.resolvedAt)}</span>
        ) : null}
      </p>

      {actions}
    </li>
  );
}
