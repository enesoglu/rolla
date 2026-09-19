import { NextResponse } from "next/server";

import { parseRowId } from "../../../../../../lib/moderation-types";
import { rejectReport } from "../../../../../../lib/resolve-report";
import { requireModerator } from "../../../../../../lib/require-moderator";

/**
 * Reject a pending report. The role check is this endpoint's own: protecting
 * the page does not protect the endpoint.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireModerator();
  if (!gate.ok) return gate.response;

  const reportId = parseRowId((await params).id);
  if (reportId === null) {
    return NextResponse.json({ error: "invalid report id" }, { status: 400 });
  }

  const result = await rejectReport({ reportId, moderatorId: gate.userId });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "report not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}
