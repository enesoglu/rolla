/**
 * The role check for moderation endpoints. Every action endpoint calls this
 * itself, first thing: protecting the page does not protect the endpoint, and
 * an endpoint that forgot the call is open to anyone with a session. Kept out
 * of the route files so `auth()` (which cannot run in a plain test) stays the
 * only thing tests have to mock.
 *
 * Real HTTP statuses: 401 when nobody is signed in, 403 when the role is not
 * enough. The body is a machine-readable code, not user-facing text.
 */
import { NextResponse } from "next/server";

import { auth } from "../auth";
import { checkAdminAccess, checkModerationAccess, type ModerationRole } from "./moderation-access";

export type ModeratorGate =
  | { ok: true; userId: string; role: ModerationRole }
  /** Return `response` from the route as is. */
  | { ok: false; response: NextResponse };

export type AdminGate =
  | { ok: true; userId: string; role: "admin" }
  /** Return `response` from the route as is. */
  | { ok: false; response: NextResponse };

export async function requireModerator(): Promise<ModeratorGate> {
  const access = checkModerationAccess(await auth());

  if (access.kind === "allowed") {
    return { ok: true, userId: access.userId, role: access.role };
  }

  if (access.kind === "unauthenticated") {
    return {
      ok: false,
      response: NextResponse.json({ error: "sign-in required" }, { status: 401 }),
    };
  }

  return {
    ok: false,
    response: NextResponse.json({ error: "moderator role required" }, { status: 403 }),
  };
}

export async function requireAdmin(): Promise<AdminGate> {
  const access = checkAdminAccess(await auth());

  if (access.kind === "allowed") {
    return { ok: true, userId: access.userId, role: access.role };
  }

  if (access.kind === "unauthenticated") {
    return {
      ok: false,
      response: NextResponse.json({ error: "sign-in required" }, { status: 401 }),
    };
  }

  return {
    ok: false,
    response: NextResponse.json({ error: "admin role required" }, { status: 403 }),
  };
}
