"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { ManualLookQuestion } from "../../../lib/revoke-contributions";
import type { MemberListResult } from "../../../lib/members";
import type { MemberListThresholds } from "../../../lib/moderation-thresholds";
import { useConfirmDialog } from "../confirm-dialog";
import { MembersView } from "./members-view";
import { INITIAL_REVOKE_FLOW_STATE, type RevokeFlowState } from "./revoke-flow";
import { fetchRevokePreview, submitRevoke } from "./submit-revoke";
import { createMembersWiring } from "./members-wiring";

/**
 * Thin React state and router wrapper around `MembersView` and `createRevokeFlow`.
 */
export function MembersClient({
  list,
  thresholds,
  manualByMember,
}: {
  list: MemberListResult;
  /** Questions left for a manual look, per revoked member, read from the database. */
  manualByMember: Record<string, ManualLookQuestion[]>;
  thresholds: Readonly<MemberListThresholds>;
}) {
  const router = useRouter();
  const [state, setState] = useState<RevokeFlowState>(INITIAL_REVOKE_FLOW_STATE);
  const [wiring] = useState(() =>
    createMembersWiring({
      fetchPreview: (memberId) => fetchRevokePreview(memberId),
      submit: (memberId, expected) => submitRevoke(memberId, expected),
      onRevoked: () => router.refresh(),
      setState,
    }),
  );

  const dialogRef = useConfirmDialog(state.confirming !== null, wiring.flow.cancel);

  // Focus moves after the render that removed the control that had it.
  useEffect(() => {
    wiring.syncFocus(state);
  }, [wiring, state]);

  return (
    <MembersView
      list={list}
      thresholds={thresholds}
      state={state}
      flow={wiring.flow}
      focusRef={wiring.ref}
      manualByMember={manualByMember}
      dialogRef={dialogRef}
    />
  );
}
