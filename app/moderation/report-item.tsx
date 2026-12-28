import type { ReactNode } from "react";

import type { ReportStatus, ReportType } from "../../lib/moderation-types";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { ChevronIcon } from "./icons";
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

export type ReportItemParts = {
  /** Set for a report that opens and closes; a settled report is always shown in full. */
  toggle?: { open: boolean; onClick: () => void };
  /** The resolve buttons of an open report. */
  actions?: ReactNode;
  /** How the last action on this report ended. */
  result?: ReactNode;
};

/**
 * One report, as a list item: a row separated by 1px line dividers, not a box.
 * A closed row keeps only what tells the reports apart, and opens wherever it is
 * pressed. `result` keeps its place among the children in every state, so React
 * keeps the element, and the focus on it, when the page is refreshed.
 */
export function renderReportItem(report: ReportItemData, { toggle, actions, result }: ReportItemParts) {
  const open = toggle?.open ?? true;
  const detailsId = `report-${report.reportId}-details`;

  return (
    <li
      key={report.reportId}
      className="relative flex flex-col gap-0.5 pb-4 pt-1.5 text-[16px] leading-[1.45]"
    >
      {toggle ? (
        <button
          type="button"
          aria-expanded={toggle.open}
          aria-describedby={detailsId}
          onClick={toggle.onClick}
          className={`${TOUCH_TARGET_CLASS} -mb-2 flex w-full cursor-pointer items-center justify-between gap-4 text-left ${
            toggle.open ? "" : "after:absolute after:inset-0"
          }`}
        >
          <strong className="font-bold text-ink">{REPORT_TYPE_LABELS[report.type]}</strong>
          <ChevronIcon direction={toggle.open ? "up" : "down"} className="-mr-1 text-quiet" />
        </button>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 pt-2.5">
          <strong className="font-bold text-ink">{REPORT_TYPE_LABELS[report.type]}</strong>
          {report.status ? (
            <span className="text-[14px] text-quiet">{REPORT_STATUS_LABELS[report.status]}</span>
          ) : null}
        </p>
      )}

      <div id={detailsId} className="flex flex-col gap-0.5">
        {open && report.note ? (
          <p className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{report.note}</p>
        ) : null}

        {report.userTypedAnswer ? (
          <p className="text-ink [overflow-wrap:anywhere]">
            Oyuncunun yazdığı: {report.userTypedAnswer}
          </p>
        ) : null}

        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[14px] text-quiet">
          {open ? <span>Şikâyetçi güveni: {formatTrustScore(report.weightAtReport)}</span> : null}
          <span>{formatDateTime(report.createdAt)}</span>
          {report.resolvedAt ? (
            <span>Sonuçlandı: {formatDateTime(report.resolvedAt)}</span>
          ) : null}
        </p>
      </div>

      {actions}

      {result}
    </li>
  );
}
