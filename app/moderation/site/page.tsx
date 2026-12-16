import { eq } from "drizzle-orm";

import { users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { getSiteMode } from "../../../lib/site-mode";
import { denyUnlessAdmin } from "../deny-unless-moderator";
import { ModerationNav } from "../moderation-nav";
import { SiteModeForm } from "./site-mode-form";
import { SiteModeView } from "./site-mode-view";

/**
 * Admin-only site-mode page (/moderation/site). Not affected by the site mode:
 * an admin can reopen a closed site from here.
 */
export default async function SiteModePage() {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;

  const state = await getSiteMode();
  const changedByName = state.changedBy ? await displayNameOf(state.changedBy) : null;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col items-start gap-lg px-md py-lg sm:p-lg">
      {ModerationNav({ active: "site", isAdmin: true })}
      <SiteModeView
        state={state}
        changedByName={changedByName}
        form={<SiteModeForm current={state.mode} />}
      />
    </main>
  );
}

async function displayNameOf(userId: string): Promise<string | null> {
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.name ?? null;
}
