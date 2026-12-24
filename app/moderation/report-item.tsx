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
 * One report, as a list item: a row separated by 1px line dividers, not a box.
 * Used by the question detail; `actions`
 * (the resolve buttons) goes below the report. Call it from a lambda, never as
 * `.map(renderReportItem)`: map would pass the index in as `actions`.
 */
export function renderReportItem(report: ReportItemData, actions?: ReactNode) {
  return (
    <li
      key={report.reportId}
      className="flex flex-col gap-2 py-5 text-[15px]"
    >
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <strong className="text-[16px] font-bold text-ink">
          {REPORT_TYPE_LABELS[report.type]}
        </strong>
        {report.status ? (
          <span className="text-[14px] text-quiet">
            {REPORT_STATUS_LABELS[report.status]}
          </span>
        ) : null}
      </p>

      {report.note ? (
        <p className="break-words whitespace-pre-wrap text-ink">{report.note}</p>
      ) : null}

      {report.userTypedAnswer ? (
        <p className="break-words text-ink">
          Oyuncunun yazdığı: <strong className="font-bold">{report.userTypedAnswer}</strong>
        </p>
      ) : null}

      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-quiet">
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
