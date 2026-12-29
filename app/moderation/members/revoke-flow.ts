/**
 * Pure confirmation and submission flow for revoking one member's
 * contributions. Kept free of React hooks (like `lib/resolve-flow.ts`) so
 * single-flight locking, server preview before confirmation, cancellation and
 * double-click safety can be tested deterministically without a DOM.
 */
import type { RequestResult } from "../../../lib/post-json";
import type { RevokeCounts } from "../../../lib/revoke-contributions";
import { createSingleFlight } from "../../../lib/single-flight";
import type {
  RevokeExecutePayload,
  RevokePreviewPayload,
  RevokeSubmitPayload,
} from "./submit-revoke";

export type ConfirmingMember = {
  memberId: string;
  displayName: string;
  preview: RevokePreviewPayload;
  /** True when the server found the plan changed since the admin last looked. */
  countsChanged: boolean;
};

export type RevokeOutcome = {
  memberId: string;
  displayName: string;
  result: RequestResult<RevokeExecutePayload>;
};

export type RevokeFlowState = {
  busy: boolean;
  /** Member whose preview counts are being fetched right now; null otherwise. */
  loadingMemberId: string | null;
  /** Member whose revocation request is in flight; null otherwise. */
  submittingMemberId: string | null;
  /** Member the open dialog asks about; null when closed. */
  confirming: ConfirmingMember | null;
  /** Outcome of the last preview failure or revocation, rendered under that row. */
  lastOutcome: RevokeOutcome | null;
};

export const INITIAL_REVOKE_FLOW_STATE: RevokeFlowState = {
  busy: false,
  loadingMemberId: null,
  submittingMemberId: null,
  confirming: null,
  lastOutcome: null,
};

export type RevokeFlowActions = {
  fetchPreview: (memberId: string) => Promise<RequestResult<RevokePreviewPayload>>;
  submit: (
    memberId: string,
    expected: RevokeCounts,
  ) => Promise<RequestResult<RevokeSubmitPayload>>;
  onRevoked?: (payload: RevokeExecutePayload) => void;
};

export type RevokeFlow = {
  readonly state: RevokeFlowState;
  ask(memberId: string, displayName: string): Promise<void>;
  confirm(): Promise<void>;
  cancel(): void;
};

export function createRevokeFlow(
  actions: RevokeFlowActions,
  onStateChange?: (state: RevokeFlowState) => void,
): RevokeFlow {
  let loadingMemberId: string | null = null;
  let submittingMemberId: string | null = null;
  let confirming: ConfirmingMember | null = null;
  let lastOutcome: RevokeOutcome | null = null;

  const snapshot = (): RevokeFlowState => ({
    busy: flight.busy,
    loadingMemberId,
    submittingMemberId,
    confirming,
    lastOutcome,
  });

  const flight = createSingleFlight(() => onStateChange?.(snapshot()));

  return {
    get state() {
      return snapshot();
    },

    async ask(memberId, displayName) {
      if (flight.busy) return;
      loadingMemberId = memberId;
      confirming = null;
      lastOutcome = null;

      await flight.run(async () => {
        const previewResult = await actions.fetchPreview(memberId);
        loadingMemberId = null;

        if (!previewResult.ok) {
          lastOutcome = { memberId, displayName, result: previewResult };
          return;
        }

        if (previewResult.value.alreadyRevoked) {
          // The preview of a revoked member carries the questions left for a
          // manual look: they come from the database, not from a past answer.
          const payload: RevokeExecutePayload = {
            status: "already_revoked",
            reportsReverted: 0,
            reviewsReverted: 0,
            changesUndone: 0,
            changesManual: previewResult.value.changesManual,
            changesQuarantined: 0,
            manualQuestions: previewResult.value.manualQuestions,
          };
          lastOutcome = { memberId, displayName, result: { ok: true, value: payload } };
          actions.onRevoked?.(payload);
          return;
        }

        confirming = {
          memberId,
          displayName,
          preview: previewResult.value,
          countsChanged: false,
        };
      });
    },

    async confirm() {
      if (flight.busy || confirming === null) return;
      const target = confirming;
      // Clear `confirming` before sending so a second synchronous click has nothing to send.
      confirming = null;
      lastOutcome = null;
      submittingMemberId = target.memberId;

      await flight.run(async () => {
        const { preview } = target;
        let result: RequestResult<RevokeSubmitPayload>;
        try {
          result = await actions.submit(target.memberId, {
            reportsCount: preview.reportsCount,
            reviewsCount: preview.reviewsCount,
            changesUndone: preview.changesUndone,
            changesManual: preview.changesManual,
            changesQuarantined: preview.changesQuarantined,
          });
        } finally {
          submittingMemberId = null;
        }

        if (result.ok && result.value.status === "plan_changed") {
          // The plan changed after the admin looked: nothing was written. The
          // 409 carries the new numbers; ask again with them.
          const changed = result.value;
          confirming = {
            ...target,
            preview: {
              ...target.preview,
              reportsCount: changed.reportsCount,
              reviewsCount: changed.reviewsCount,
              changesUndone: changed.changesUndone,
              changesManual: changed.changesManual,
              changesQuarantined: changed.changesQuarantined,
              manualQuestions: changed.manualQuestions,
            },
            countsChanged: true,
          };
          return;
        }

        lastOutcome = {
          memberId: target.memberId,
          displayName: target.displayName,
          result: result as RequestResult<RevokeExecutePayload>,
        };
        if (result.ok) {
          actions.onRevoked?.(result.value as RevokeExecutePayload);
        }
      });
    },

    cancel() {
      if (flight.busy || confirming === null) return;
      confirming = null;
      onStateChange?.(snapshot());
    },
  };
}
