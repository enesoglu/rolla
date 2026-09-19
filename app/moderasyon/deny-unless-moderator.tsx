import { redirect } from "next/navigation";
import type { ReactElement } from "react";

import { auth } from "../../auth";
import { checkModerationAccess } from "../../lib/moderation-access";
import { NoAccess } from "./no-access";

/**
 * The gate every page under /moderasyon runs before it reads anything.
 *
 * Returns the screen to render instead of the page when the caller may not
 * see it, or null when the page may go on. Nobody signed in is redirected to
 * /giris. It lives in each page, not in a layout: layouts are not re-run on
 * client navigation, so a check placed there would not protect the pages
 * below it.
 *
 *   const denied = await denyUnlessModerator();
 *   if (denied) return denied;
 */
export async function denyUnlessModerator(): Promise<ReactElement | null> {
  const access = checkModerationAccess(await auth());

  if (access.kind === "unauthenticated") redirect("/giris");
  if (access.kind === "forbidden") return <NoAccess />;

  return null;
}
