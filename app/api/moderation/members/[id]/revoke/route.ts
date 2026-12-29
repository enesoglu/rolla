import { NextResponse } from "next/server";

import { parseMemberId } from "../../../../../../lib/members";
import { rateLimiter, rateLimitResponse } from "../../../../../../lib/rate-limit";
import { readJsonBody } from "../../../../../../lib/read-json-body";
import { requireAdmin } from "../../../../../../lib/require-moderator";
import {
  previewRevokeContributions,
  revokeContributions,
  type RevokeCounts,
} from "../../../../../../lib/revoke-contributions";

/**
 * Preview (GET) and execute (POST) revoking all live contributions of one
 * member. Admin-only on the server, checked independently on both methods.
 *
 * Order matches the moderation endpoints: sign-in (401), admin role (403),
 * pace limit (429), member id (400), body on POST (400/413), target lookup
 * (404/403), then preview or single-transaction revocation (200).
 *
 * The POST body carries the five counts the admin saw in the confirmation. The
 * transaction compares them with a fresh plan after locking; when they differ
 * nothing is written and the answer is 409 with the new counts.
 */

const COUNT_KEYS = [
  "reportsCount",
  "reviewsCount",
  "changesUndone",
  "changesManual",
  "changesQuarantined",
] as const;

function parseExpectedCounts(body: Record<string, unknown>): RevokeCounts | null {
  const raw = body.expected;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const key of COUNT_KEYS) {
    const value = rec[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
      return null;
    }
    out[key] = value;
  }
  return out as RevokeCounts;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate.response;

  const limit = rateLimiter.check("admin-members", gate.userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const memberId = parseMemberId((await params).id);
  if (memberId === null) {
    return NextResponse.json({ error: "invalid member id" }, { status: 400 });
  }

  const result = await previewRevokeContributions({
    memberId,
    adminId: gate.userId,
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "member not found" }, { status: 404 });
  }
  if (result.status === "target_is_admin") {
    return NextResponse.json({ error: "cannot revoke an admin" }, { status: 403 });
  }

  return NextResponse.json(result);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate.response;

  const limit = rateLimiter.check("admin-members", gate.userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const memberId = parseMemberId((await params).id);
  if (memberId === null) {
    return NextResponse.json({ error: "invalid member id" }, { status: 400 });
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const expected = parseExpectedCounts(parsed.body);
  if (expected === null) {
    return NextResponse.json(
      { error: "expected must carry the five counts of the confirmation" },
      { status: 400 },
    );
  }

  const result = await revokeContributions({
    memberId,
    adminId: gate.userId,
    expected,
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "member not found" }, { status: 404 });
  }
  if (result.status === "target_is_admin") {
    return NextResponse.json({ error: "cannot revoke an admin" }, { status: 403 });
  }
  if (result.status === "plan_changed") {
    return NextResponse.json(result, { status: 409 });
  }

  return NextResponse.json(result);
}
