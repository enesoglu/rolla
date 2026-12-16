/**
 * Member directory for the admin moderation panel: lists members with their
 * report accuracy, trust score, review count and revocation status.
 *
 * Privacy rule: a member's e-mail is NEVER exposed when a name exists. Rows
 * carry only `displayName`, derived here on the server, so neither the page
 * nor any client state ever receives the raw e-mail of a named member.
 */
import { and, asc, desc, inArray, sql } from "drizzle-orm";

import { questionReviews, userRole, users } from "../db/schema";
import { db } from "./db";
import type { DbExecutor } from "./db-executor";
import {
  MEMBER_LIST_THRESHOLDS,
  type MemberListThresholds,
} from "./moderation-thresholds";
import { MAX_ROW_ID } from "./moderation-types";

export type UserRole = (typeof userRole.enumValues)[number];

export type MemberFilter = "low_accuracy" | "all";

export type MemberRow = {
  userId: string;
  /** Name when present; falls back to e-mail only when no name exists, then id. */
  displayName: string;
  role: UserRole;
  reportsAccurate: number;
  reportsResolved: number;
  trustScore: number;
  reviewCount: number;
  contributionsRevokedAt: Date | null;
};

export type MemberListResult = {
  rows: MemberRow[];
  filter: MemberFilter;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  counts: {
    lowAccuracy: number;
    all: number;
  };
};

/**
 * Picks the visible label for a member without leaking e-mail when a non-blank
 * name exists.
 */
export function memberDisplayName(user: {
  id: string;
  name: string | null;
  email: string | null;
}): string {
  const name = user.name?.trim();
  if (name) return name;
  const email = user.email?.trim();
  if (email) return email;
  return user.id;
}

/**
 * Parses the `?filtre=` query parameter of `/moderation/members`. Unknown or
 * repeated values fall back to the default `"low_accuracy"` filter.
 */
export function parseMemberFilter(value: string | string[] | undefined): MemberFilter {
  if (value === "herkes" || value === "all") return "all";
  return "low_accuracy";
}

/**
 * Parses the 1-based `?sayfa=` query parameter of `/moderation/members`.
 * Anything that is not a positive integer within bounds falls back to page 1.
 */
export function parseMemberPage(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return 1;
  const parsed = Number(value);
  return parsed <= MAX_ROW_ID ? parsed : 1;
}

/**
 * Validates a `users.id` URL segment: non-empty text with no surrounding
 * whitespace and bounded length. Unlike serial integer row ids, Auth.js user
 * ids are text strings (UUIDs or custom ids).
 */
export function parseMemberId(value: string): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 255) return null;
  if (value.trim() !== value) return null;
  return value;
}

function lowAccuracyCondition(thresholds: Readonly<MemberListThresholds>) {
  return and(
    sql`${users.reportsResolved} > 0`,
    sql`${users.reportsResolved} >= ${thresholds.minResolvedReports}`,
    sql`(${users.reportsAccurate}::numeric / NULLIF(${users.reportsResolved}, 0)::numeric) < ${thresholds.lowAccuracyRate}`,
  );
}

export async function listMembers(options: {
  filter?: MemberFilter;
  page?: number;
  thresholds?: Readonly<MemberListThresholds>;
  executor?: DbExecutor;
} = {}): Promise<MemberListResult> {
  const filter = options.filter ?? "low_accuracy";
  const thresholds = options.thresholds ?? MEMBER_LIST_THRESHOLDS;
  const pageSize = thresholds.pageSize;
  const page =
    options.page !== undefined && Number.isInteger(options.page) && options.page >= 1
      ? options.page
      : 1;
  const executor = options.executor ?? db;

  const lowAccWhere = lowAccuracyCondition(thresholds);

  const [allCountRow] = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(users);
  const [lowAccCountRow] = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(lowAccWhere);

  const allCount = allCountRow?.count ?? 0;
  const lowAccuracyCount = lowAccCountRow?.count ?? 0;
  const totalCount = filter === "low_accuracy" ? lowAccuracyCount : allCount;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const offset = (page - 1) * pageSize;

  const baseQuery = executor
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      reportsAccurate: users.reportsAccurate,
      reportsResolved: users.reportsResolved,
      trustScore: users.trustScore,
      contributionsRevokedAt: users.contributionsRevokedAt,
    })
    .from(users);

  const filteredQuery = filter === "low_accuracy" ? baseQuery.where(lowAccWhere) : baseQuery;

  const userRows = await filteredQuery
    .orderBy(
      sql`(${users.reportsAccurate}::numeric / NULLIF(${users.reportsResolved}, 0)::numeric) asc nulls last`,
      desc(users.reportsResolved),
      asc(users.createdAt),
      asc(users.id),
    )
    .limit(pageSize)
    .offset(offset);

  const reviewCounts = new Map<string, number>();
  if (userRows.length > 0) {
    const ids = userRows.map((row) => row.id);
    const grouped = await executor
      .select({
        userId: questionReviews.userId,
        count: sql<number>`count(*)::int`,
      })
      .from(questionReviews)
      .where(inArray(questionReviews.userId, ids))
      .groupBy(questionReviews.userId);

    for (const row of grouped) {
      reviewCounts.set(row.userId, row.count);
    }
  }

  const rows: MemberRow[] = userRows.map((user) => ({
    userId: user.id,
    displayName: memberDisplayName(user),
    role: user.role,
    reportsAccurate: user.reportsAccurate,
    reportsResolved: user.reportsResolved,
    trustScore: user.trustScore,
    reviewCount: reviewCounts.get(user.id) ?? 0,
    contributionsRevokedAt: user.contributionsRevokedAt,
  }));

  return {
    rows,
    filter,
    page,
    pageSize,
    totalCount,
    totalPages,
    counts: {
      lowAccuracy: lowAccuracyCount,
      all: allCount,
    },
  };
}
