/**
 * The members page's whole client wiring: the revoke flow plus where keyboard
 * focus goes as it moves. `MembersClient` holds hooks and cannot be called in a
 * plain test; this factory has none, and the client and the tests use the SAME
 * instance shape (as `app/play/play-wiring.ts` does), so the client cannot skip
 * a rule written here.
 *
 * Focus rules, because the control that had focus is removed from the page at
 * each step and the keyboard user would otherwise land on the document start:
 *   - the confirmation opens (or opens again with new counts): its heading
 *   - cancel: back to that member's trigger
 *   - submit: the progress text, then the result when it arrives
 *   - a preview that fails or finds the member already revoked: the result
 */
import type { RevokeCounts } from "../../../lib/revoke-contributions";
import type { RequestResult } from "../../../lib/post-json";
import {
  createRevokeFlow,
  INITIAL_REVOKE_FLOW_STATE,
  type RevokeFlow,
  type RevokeFlowState,
} from "./revoke-flow";
import type {
  RevokeExecutePayload,
  RevokePreviewPayload,
  RevokeSubmitPayload,
} from "./submit-revoke";

export type FocusPart = "trigger" | "confirmation" | "progress" | "result";
export type FocusTarget = { memberId: string; part: FocusPart };
type Focusable = { focus(): void };

/** Where focus belongs after the flow moved from `prev` to `next`; null when it stays. */
export function revokeFocusTarget(
  prev: RevokeFlowState,
  next: RevokeFlowState,
): FocusTarget | null {
  if (
    next.confirming &&
    (prev.confirming?.memberId !== next.confirming.memberId ||
      prev.confirming.preview !== next.confirming.preview)
  ) {
    return { memberId: next.confirming.memberId, part: "confirmation" };
  }
  if (next.submittingMemberId && prev.submittingMemberId !== next.submittingMemberId) {
    return { memberId: next.submittingMemberId, part: "progress" };
  }
  if (next.lastOutcome && prev.lastOutcome !== next.lastOutcome) {
    return { memberId: next.lastOutcome.memberId, part: "result" };
  }
  if (prev.confirming && !next.confirming && !next.submittingMemberId && !next.lastOutcome) {
    return { memberId: prev.confirming.memberId, part: "trigger" };
  }
  return null;
}

export type MembersWiringDeps = {
  fetchPreview: (memberId: string) => Promise<RequestResult<RevokePreviewPayload>>;
  submit: (
    memberId: string,
    expected: RevokeCounts,
  ) => Promise<RequestResult<RevokeSubmitPayload>>;
  onRevoked?: (payload: RevokeExecutePayload) => void;
  setState: (state: RevokeFlowState) => void;
};

export type MembersWiring = {
  readonly flow: RevokeFlow;
  /** A stable callback ref for one member's element of one part. */
  ref(memberId: string, part: FocusPart): (node: Focusable | null) => void;
  /** Call after each render that followed a state change (a `useEffect` on the state). */
  syncFocus(next: RevokeFlowState): void;
};

export function createMembersWiring(deps: MembersWiringDeps): MembersWiring {
  const nodes = new Map<string, Focusable>();
  const refs = new Map<string, (node: Focusable | null) => void>();
  const keyOf = (memberId: string, part: FocusPart) => `${part}:${memberId}`;
  let lastSeen: RevokeFlowState = INITIAL_REVOKE_FLOW_STATE;

  const flow = createRevokeFlow(
    {
      fetchPreview: deps.fetchPreview,
      submit: deps.submit,
      onRevoked: deps.onRevoked,
    },
    deps.setState,
  );

  return {
    flow,

    ref(memberId, part) {
      const key = keyOf(memberId, part);
      let callback = refs.get(key);
      if (!callback) {
        callback = (node) => {
          if (node) nodes.set(key, node);
          else nodes.delete(key);
        };
        refs.set(key, callback);
      }
      return callback;
    },

    syncFocus(next) {
      const target = revokeFocusTarget(lastSeen, next);
      lastSeen = next;
      if (target) nodes.get(keyOf(target.memberId, target.part))?.focus();
    },
  };
}
