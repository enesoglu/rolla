import {
  reportStatus,
  reportType,
  type answerOrigin,
  type questionStatus,
  type revisionType,
} from "../db/schema";

export type ReportType = (typeof reportType.enumValues)[number];
export type ReportStatus = (typeof reportStatus.enumValues)[number];
export type QuestionStatus = (typeof questionStatus.enumValues)[number];
export type AnswerOrigin = (typeof answerOrigin.enumValues)[number];
export type RevisionType = (typeof revisionType.enumValues)[number];

export const REPORT_TYPES: readonly ReportType[] = reportType.enumValues;
export const REPORT_STATUSES: readonly ReportStatus[] = reportStatus.enumValues;

/**
 * Largest value of a Postgres `integer` key; a bigger id would make the query
 * fail. Both id kinds sit on this one bound: the URL segment of the
 * moderation routes (`parseRowId` below) and the JSON body ids
 * (`parseBodyId` in lib/read-json-body.ts) — one number, one source.
 */
export const MAX_ROW_ID = 2_147_483_647;

/**
 * A row id taken from a URL segment: digits only, at least 1, and within the
 * integer range of the column. Anything else is not an id.
 */
export function parseRowId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return id <= MAX_ROW_ID ? id : null;
}

/**
 * The `?tur=` filter of the queue. Anything that is not exactly one known
 * report type (unknown value, repeated parameter, empty) means "no filter".
 */
export function parseReportType(value: string | string[] | undefined): ReportType | null {
  return typeof value === "string" && REPORT_TYPES.includes(value as ReportType)
    ? (value as ReportType)
    : null;
}
