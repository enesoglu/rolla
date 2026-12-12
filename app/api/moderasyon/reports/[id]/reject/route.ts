import { NextResponse } from "next/server";

import { parseRowId } from "../../../../../../lib/moderation-types";
import { rateLimiter, rateLimitResponse } from "../../../../../../lib/rate-limit";
import { readJsonBody } from "../../../../../../lib/read-json-body";
import { rejectReport } from "../../../../../../lib/resolve-report";
import { requireModerator } from "../../../../../../lib/require-moderator";

/**
 * Reject a pending report. The role check is this endpoint's own: protecting
 * the page does not protect the endpoint.
 *
 * The order is the moderation trio's one order: sign-in (401), role (403),
 * limit (429), report id (400), body (400/413) — the limit before the body
 * so garbage requests still cost one, the id before the body so a huge
 * payload on a broken URL answers 400, not 413.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;

  const limit = rateLimiter.check("moderation", gate.userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const reportId = parseRowId((await params).id);
  if (reportId === null) {
    return NextResponse.json({ error: "invalid report id" }, { status: 400 });
  }

  // Reject reads no fields, but its body goes through the same gate as
  // everywhere else: one reader, one size cap, no route-specific parsing.
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await rejectReport({ reportId, moderatorId: gate.userId });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "report not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}
