import type { reportStatus, reportType } from "../db/schema";

export type ReportType = (typeof reportType.enumValues)[number];
export type ReportStatus = (typeof reportStatus.enumValues)[number];
