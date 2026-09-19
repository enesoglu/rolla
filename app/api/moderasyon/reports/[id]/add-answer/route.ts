import { NextResponse } from "next/server";

import { parseRowId } from "../../../../../../lib/moderation-types";
import { addAnswerFromReport, type AddAnswerSource } from "../../../../../../lib/resolve-report";
import { requireModerator } from "../../../../../../lib/require-moderator";

/**
 * `{ "source": "typed" }` adds the answer the reporting player typed;
 * `{ "source": "rejected", "normalizedAnswer": "..." }` adds one of the
 * question's rejected answers. Anything else is not a source.
 */
function parseSource(body: unknown): AddAnswerSource | null {
  const { source, normalizedAnswer } = (body ?? {}) as Record<string, unknown>;

  if (source === "typed") return { kind: "typed" };
  if (source === "rejected" && typeof normalizedAnswer === "string" && normalizedAnswer !== "") {
    return { kind: "rejected", normalizedAnswer };
  }
  return null;
}

/**
 * Add an accepted answer because of a pending report and resolve the report.
 * The role check is this endpoint's own.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;

  const reportId = parseRowId((await params).id);
  if (reportId === null) {
    return NextResponse.json({ error: "invalid report id" }, { status: 400 });
  }

  const source = parseSource(await request.json().catch(() => null));
  if (source === null) {
    return NextResponse.json({ error: "invalid answer source" }, { status: 400 });
  }

  const result = await addAnswerFromReport({ reportId, moderatorId: gate.userId, source });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "report not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}
