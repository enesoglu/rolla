/**
 * What a page needs to decide what to show: the session, whether the visitor
 * is staff (moderator or admin, who pass a closed site), and the site mode.
 */
import { auth } from "../auth";
import { checkModerationAccess } from "./moderation-access";
import { getSiteMode, type SiteModeState } from "./site-mode";

export async function getViewer() {
  const [session, mode] = await Promise.all([auth(), getSiteMode()]);
  const staff = checkModerationAccess(session).kind === "allowed";
  const closedToViewer = mode.mode === "closed" && !staff;
  return { session, staff, mode: mode as SiteModeState, closedToViewer };
}
