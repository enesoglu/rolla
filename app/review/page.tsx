import { redirect } from "next/navigation";

import { auth } from "../../auth";
import { checkModerationAccess } from "../../lib/moderation-access";
import ReviewClient from "./review-client";

/**
 * Server-side gate for the review screen. Clue review is restricted to
 * moderators and admins: signed-out visitors go to /login, regular members go
 * home. The queue itself is on the endpoint (app/api/review), which enforces the
 * same role; this only gates the page. Site closed mode is not checked because
 * moderators pass through closed mode.
 */
export default async function ReviewPage() {
  const session = await auth();
  const access = checkModerationAccess(session);
  if (access.kind === "unauthenticated") {
    redirect("/login");
  }
  if (access.kind !== "allowed") {
    redirect("/");
  }

  return <ReviewClient />;
}
