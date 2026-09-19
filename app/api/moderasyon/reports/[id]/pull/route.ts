import { NextResponse } from "next/server";

import { parseRowId } from "../../../../../../lib/moderation-types";
import { pullQuestion, type PullTarget } from "../../../../../../lib/resolve-report";
import { requireModerator } from "../../../../../../lib/require-moderator";

const PULL_TARGETS: readonly PullTarget[] = ["quarantined", "retired"];

/**
 * Pull the reported question out of play and close all of its pending reports:
 * `{ "status": "quarantined" | "retired", "expectedCloseCount"?: number }`.
 * `expectedCloseCount` is the number of pending reports the moderator was told
 * would close; when given and wrong, nothing is resolved. The role check is this
 * endpoint's own.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;

  const reportId = parseRowId((await params).id);
  if (reportId === null) {
    return NextResponse.json({ error: "invalid report id" }, { status: 400 });
  }

  const body: unknown = await request.json().catch(() => null);
  const { status: target, expectedCloseCount } = (body ?? {}) as Record<string, unknown>;
  if (!PULL_TARGETS.includes(target as PullTarget)) {
    return NextResponse.json(
      { error: "status must be quarantined or retired" },
      { status: 400 },
    );
  }
  // The report being pulled from is itself pending, so at least one report closes.
  if (
    expectedCloseCount !== undefined &&
    !(Number.isInteger(expectedCloseCount) && (expectedCloseCount as number) >= 1)
  ) {
    return NextResponse.json(
      { error: "expectedCloseCount must be a positive integer" },
      { status: 400 },
    );
  }

  const result = await pullQuestion({
    reportId,
    moderatorId: gate.userId,
    target: target as PullTarget,
    expectedCloseCount: expectedCloseCount as number | undefined,
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "report not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}
