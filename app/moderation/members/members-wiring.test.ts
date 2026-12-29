import { describe, expect, it, vi } from "vitest";

import type { RequestResult } from "../../../lib/post-json";
import { MembersView } from "./members-view";
import { createMembersWiring, revokeFocusTarget } from "./members-wiring";
import { findAll, findOne, handler, buttonLabelled } from "../../../tests/support/element-tree";
import { INITIAL_REVOKE_FLOW_STATE, type RevokeFlowState } from "./revoke-flow";
import type {
  RevokeExecutePayload,
  RevokePreviewPayload,
  RevokeSubmitPayload,
} from "./submit-revoke";
import type { MemberListResult } from "../../../lib/members";
import { MEMBER_LIST_THRESHOLDS } from "../../../lib/moderation-thresholds";

const PREVIEW: RevokePreviewPayload = {
  status: "ok",
  memberId: "u1",
  displayName: "Deniz K.",
  alreadyRevoked: false,
  reportsCount: 2,
  reviewsCount: 1,
  changesUndone: 1,
  changesManual: 0,
  changesQuarantined: 0,
  manualQuestions: [],
};
const EXECUTED: RevokeExecutePayload = {
  status: "revoked",
  reportsReverted: 2,
  reviewsReverted: 1,
  changesUndone: 1,
  changesManual: 0,
  changesQuarantined: 0,
  manualQuestions: [],
};

const LIST: MemberListResult = {
  rows: [
    {
      userId: "u1",
      displayName: "Deniz K.",
      role: "user",
      reportsAccurate: 1,
      reportsResolved: 12,
      trustScore: 0.3,
      reviewCount: 4,
      contributionsRevokedAt: null,
    },
  ],
  filter: "low_accuracy",
  page: 1,
  pageSize: 50,
  totalCount: 1,
  totalPages: 1,
  counts: { lowAccuracy: 1, all: 1 },
};

/**
 * The client in miniature: state lives in a variable, and after every state
 * change the effect the client runs (`syncFocus`) is called, as React would
 * after rendering. Fake elements stand in for the DOM nodes the refs reach.
 */
function harness(options: {
  fetchPreview?: () => Promise<RequestResult<RevokePreviewPayload>>;
  submit?: () => Promise<RequestResult<RevokeSubmitPayload>>;
} = {}) {
  let state: RevokeFlowState = INITIAL_REVOKE_FLOW_STATE;
  const focused: string[] = [];
  const wiring = createMembersWiring({
    fetchPreview: options.fetchPreview ?? (async () => ({ ok: true, value: PREVIEW })),
    submit: options.submit ?? (async () => ({ ok: true, value: EXECUTED })),
    setState: (next) => {
      state = next;
      wiring.syncFocus(next);
    },
  });
  for (const part of ["trigger", "confirmation", "progress", "result"] as const) {
    wiring.ref("u1", part)({ focus: () => focused.push(part) });
  }
  const render = () =>
    MembersView({
      list: LIST,
      thresholds: MEMBER_LIST_THRESHOLDS,
      state,
      flow: wiring.flow,
      focusRef: wiring.ref,
    });
  return { wiring, focused, render, getState: () => state };
}

describe("focus through the members wiring", () => {
  it("moves focus to the confirmation on open, back to the trigger on cancel", async () => {
    const h = harness();

    await h.wiring.flow.ask("u1", "Deniz K.");
    expect(h.focused).toEqual(["confirmation"]);

    h.wiring.flow.cancel();
    expect(h.focused).toEqual(["confirmation", "trigger"]);
  });

  it("moves focus to the progress text on submit, then to the result", async () => {
    const h = harness();
    await h.wiring.flow.ask("u1", "Deniz K.");
    h.focused.length = 0;

    await h.wiring.flow.confirm();

    expect(h.focused).toEqual(["progress", "result"]);
  });

  it("moves focus to the result when the preview fails", async () => {
    const h = harness({
      fetchPreview: async () => ({ ok: false, reason: "http", status: 500 }),
    });

    await h.wiring.flow.ask("u1", "Deniz K.");

    expect(h.focused).toEqual(["result"]);
  });

  it("returns to the confirmation, not the result, when the server found the numbers changed", async () => {
    const fetchPreview = vi.fn(async () => ({ ok: true as const, value: PREVIEW }));
    const h = harness({
      fetchPreview,
      submit: async () => ({
        ok: true,
        value: {
          status: "plan_changed",
          reportsCount: 2,
          reviewsCount: 1,
          changesUndone: 1,
          changesManual: 4,
          changesQuarantined: 0,
          manualQuestions: [],
        },
      }),
    });
    await h.wiring.flow.ask("u1", "Deniz K.");
    h.focused.length = 0;

    await h.wiring.flow.confirm();

    expect(h.focused).toEqual(["progress", "confirmation"]);
    expect(h.getState().confirming?.countsChanged).toBe(true);
    expect(h.getState().confirming?.preview.changesManual).toBe(4);
    expect(fetchPreview).toHaveBeenCalledTimes(1);
  });

  it("renders elements for every part it focuses, so the refs reach something", async () => {
    const h = harness();
    const trigger = findOne(h.render(), buttonLabelled("Katkılarını geri al"));
    expect(trigger.props["aria-label"]).toBe("Katkılarını geri al: Deniz K.");
    expect(trigger.props.ref).toBe(h.wiring.ref("u1", "trigger"));

    handler(trigger, "onClick")();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const open = h.render();
    const cancel = findOne(open, buttonLabelled("Vazgeç"));
    expect(cancel.props.ref).toBe(h.wiring.ref("u1", "confirmation"));
    // The trigger stays on the page behind the dialog, so focus can go back to it.
    const triggers = findAll(open, (el) => el.props.ref === h.wiring.ref("u1", "trigger"));
    expect(triggers).toHaveLength(1);
  });
});

describe("revokeFocusTarget", () => {
  it("leaves focus alone when nothing it cares about changed", () => {
    expect(revokeFocusTarget(INITIAL_REVOKE_FLOW_STATE, INITIAL_REVOKE_FLOW_STATE)).toBeNull();
    expect(
      revokeFocusTarget(INITIAL_REVOKE_FLOW_STATE, { ...INITIAL_REVOKE_FLOW_STATE, busy: true, loadingMemberId: "u1" }),
    ).toBeNull();
  });
});
