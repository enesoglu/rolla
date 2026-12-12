import { NextResponse } from "next/server";

import { parseRowId } from "../../../../../../lib/moderation-types";
import { rateLimiter, rateLimitResponse } from "../../../../../../lib/rate-limit";
import { readJsonBody } from "../../../../../../lib/read-json-body";
import { addAnswerFromReport, type AddAnswerSource } from "../../../../../../lib/resolve-report";
import { requireModerator } from "../../../../../../lib/require-moderator";

/**
 * `{ "source": "typed" }` adds the answer the reporting player typed;
 * `{ "source": "rejected", "normalizedAnswer": "..." }` adds one of the
 * question's rejected answers. Anything else is not a source.
 */
function parseSource(body: Record<string, unknown>): AddAnswerSource | null {
  const { source, normalizedAnswer } = body;

  if (source === "typed") return { kind: "typed" };
  if (source === "rejected" && typeof normalizedAnswer === "string" && normalizedAnswer !== "") {
    return { kind: "rejected", normalizedAnswer };
  }
  return null;
}

/**
 * Add an accepted answer because of a pending report and resolve the report.
 * The role check is this endpoint's own. Order: sign-in (401), role (403),
 * limit (429), id and body (400) - the limit sits before the body so garbage
 * requests still cost one, and after the gate so a stranger spends no quota.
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

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const source = parseSource(parsed.body);
  if (source === null) {
    return NextResponse.json({ error: "invalid answer source" }, { status: 400 });
  }

  const result = await addAnswerFromReport({ reportId, moderatorId: gate.userId, source });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "report not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}
