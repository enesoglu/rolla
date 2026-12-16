import { redirect } from "next/navigation";
import type { ReactElement } from "react";

import { auth } from "../../auth";
import {
  checkAdminAccess,
  checkModerationAccess,
  type ModerationRole,
} from "../../lib/moderation-access";
import { NoAccess } from "./no-access";

export type ModeratorPageGate =
  | { allowed: true; userId: string; role: ModerationRole }
  | { allowed: false; denied: ReactElement };

/**
 * Runs the moderation page check once and carries the caller's verified role so
 * pages can render admin-only navigation links without querying `auth()` again.
 */
export async function gateModeratorPage(): Promise<ModeratorPageGate> {
  const access = checkModerationAccess(await auth());

  if (access.kind === "unauthenticated") redirect("/login");
  if (access.kind === "forbidden") return { allowed: false, denied: <NoAccess /> };

  return { allowed: true, userId: access.userId, role: access.role };
}

/**
 * The gate every page under /moderation runs before it reads anything.
 *
 * Returns the screen to render instead of the page when the caller may not
 * see it, or null when the page may go on. Nobody signed in is redirected to
 * /login. It lives in each page, not in a layout: layouts are not re-run on
 * client navigation, so a check placed there would not protect the pages
 * below it.
 *
 *   const denied = await denyUnlessModerator();
 *   if (denied) return denied;
 */
export async function denyUnlessModerator(): Promise<ReactElement | null> {
  const gate = await gateModeratorPage();
  return gate.allowed ? null : gate.denied;
}

/**
 * Admin-only variant of `denyUnlessModerator` for /moderation/members.
 * Moderators are signed in, so they receive the static no-access screen (the
 * admin-only wording, with a way back to /moderation) rather than a sign-in
 * redirect; visitors who are signed out go to /login. Like every page here it
 * renders a message instead of answering HTTP 401/403.
 */
export async function denyUnlessAdmin(): Promise<ReactElement | null> {
  const session = await auth();
  const access = checkAdminAccess(session);

  if (access.kind === "unauthenticated") redirect("/login");
  if (access.kind === "forbidden") {
    // A moderator is let into the panel but not onto this page: say so.
    return <NoAccess adminOnly={session?.user?.role === "moderator"} />;
  }

  return null;
}
