import { reportType, type reportStatus } from "../db/schema";

export type ReportType = (typeof reportType.enumValues)[number];
export type ReportStatus = (typeof reportStatus.enumValues)[number];

export const REPORT_TYPES: readonly ReportType[] = reportType.enumValues;

/**
 * The `?tur=` filter of the queue. Anything that is not exactly one known
 * report type (unknown value, repeated parameter, empty) means "no filter".
 */
export function parseReportType(value: string | string[] | undefined): ReportType | null {
  return typeof value === "string" && REPORT_TYPES.includes(value as ReportType)
    ? (value as ReportType)
    : null;
}
