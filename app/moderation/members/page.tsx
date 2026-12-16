import {
  listMembers,
  parseMemberFilter,
  parseMemberPage,
} from "../../../lib/members";
import { MEMBER_LIST_THRESHOLDS } from "../../../lib/moderation-thresholds";
import { db } from "../../../lib/db";
import {
  listManualLookQuestions,
  type ManualLookQuestion,
} from "../../../lib/revoke-contributions";
import { denyUnlessAdmin } from "../deny-unless-moderator";
import { MembersClient } from "./members-client";

/**
 * Admin-only members page (/moderasyon/uyeler). Runs the server-side admin
 * gate before reading search parameters or querying the database.
 */
export default async function MembersAdminPage({
  searchParams,
}: {
  searchParams: Promise<{
    filtre?: string | string[];
    sayfa?: string | string[];
  }>;
}) {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;

  const params = await searchParams;
  const filter = parseMemberFilter(params.filtre);
  const page = parseMemberPage(params.sayfa);

  const list = await listMembers({
    filter,
    page,
    thresholds: MEMBER_LIST_THRESHOLDS,
  });

  // Questions left for a manual look are derived from the tables, so a revoked
  // member's row shows them on every visit, not only right after the revocation.
  const manualByMember: Record<string, ManualLookQuestion[]> = {};
  await Promise.all(
    list.rows
      .filter((row) => row.contributionsRevokedAt !== null)
      .map(async (row) => {
        const { manualQuestions } = await listManualLookQuestions(db, row.userId);
        if (manualQuestions.length > 0) manualByMember[row.userId] = manualQuestions;
      }),
  );

  return (
    <MembersClient
      list={list}
      thresholds={MEMBER_LIST_THRESHOLDS}
      manualByMember={manualByMember}
    />
  );
}
