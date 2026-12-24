import { eq } from "drizzle-orm";

import { users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { getSiteMode } from "../../../lib/site-mode";
import { denyUnlessAdmin } from "../deny-unless-moderator";
import { ModerationHeader } from "../moderation-nav";
import { SiteModeForm } from "./site-mode-form";
import { SiteModeView } from "./site-mode-view";

/**
 * Admin-only site-mode page (/moderation/site).
 * Not affected by the site mode: an admin can reopen a closed site from here.
 */
export default async function SiteModePage() {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;

  const state = await getSiteMode();
  const changedByName = state.changedBy ? await displayNameOf(state.changedBy) : null;

  return (
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      {ModerationHeader({ active: "site", isAdmin: true })}

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start px-5 pb-16 pt-2 sm:px-8 lg:px-16 lg:pt-4">
        <SiteModeView
          state={state}
          changedByName={changedByName}
          form={<SiteModeForm current={state.mode} />}
        />
      </main>
    </div>
  );
}

async function displayNameOf(userId: string): Promise<string | null> {
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.name ?? null;
}
