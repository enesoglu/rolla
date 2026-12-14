import { NextResponse } from "next/server";

import { rateLimiter, rateLimitResponse } from "../../../../lib/rate-limit";
import { readJsonBody } from "../../../../lib/read-json-body";
import { requireAdmin } from "../../../../lib/require-moderator";
import { isSiteMode, setSiteMode } from "../../../../lib/site-mode";

/**
 * Admin switch for the site mode (lib/site-mode.ts). Not affected by the mode
 * itself: an admin can always reopen a closed site.
 *
 * Order matches the moderation endpoints: sign-in (401), admin role (403),
 * pace limit (429), body (400/413), then the change (200).
 */
export async function POST(request: Request) {
  const gate = await requireAdmin();
  if (!gate.ok) return gate.response;

  const limit = rateLimiter.check("site-mode", gate.userId);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const mode = parsed.body.mode;
  if (!isSiteMode(mode)) {
    return NextResponse.json({ error: "mode must be open, login or closed" }, { status: 400 });
  }

  await setSiteMode(mode, gate.userId, "Yönetici değiştirdi");
  return NextResponse.json({ mode });
}
