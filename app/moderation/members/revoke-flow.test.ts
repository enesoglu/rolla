import { describe, expect, it, vi } from "vitest";

import { createRevokeFlow, type RevokeFlowState } from "./revoke-flow";
import type { RevokeExecutePayload, RevokePreviewPayload } from "./submit-revoke";

const PREVIEW: RevokePreviewPayload = {
  status: "ok",
  memberId: "u1",
  displayName: "Deniz K.",
  alreadyRevoked: false,
  reportsCount: 5,
  reviewsCount: 12,
  changesUndone: 2,
  changesManual: 1,
  changesQuarantined: 1,
  manualQuestions: [{ questionId: 44, locale: "tr" as const, letter: "i", clue: "Soğuk mevsim" }],
};

const EXECUTED: RevokeExecutePayload = {
  status: "revoked",
  reportsReverted: 5,
  reviewsReverted: 12,
  changesUndone: 2,
  changesManual: 1,
  changesQuarantined: 1,
  manualQuestions: [{ questionId: 44, locale: "tr" as const, letter: "i", clue: "Soğuk mevsim" }],
};

describe("createRevokeFlow", () => {
  it("fetches server preview counts on ask before opening confirmation, and sends nothing to submit yet", async () => {
    const fetchPreview = vi.fn(async () => ({ ok: true as const, value: PREVIEW }));
    const submit = vi.fn(async () => ({ ok: true as const, value: EXECUTED }));
    const states: RevokeFlowState[] = [];

    const flow = createRevokeFlow({ fetchPreview, submit }, (s) => states.push(s));
    await flow.ask("u1", "Deniz K.");

    expect(fetchPreview).toHaveBeenCalledWith("u1");
    expect(submit).not.toHaveBeenCalled();
    expect(states[0]).toMatchObject({ busy: true, loadingMemberId: "u1", confirming: null });
    expect(flow.state).toEqual({
      busy: false,
      loadingMemberId: null,
      submittingMemberId: null,
      confirming: { memberId: "u1", displayName: "Deniz K.", preview: PREVIEW, countsChanged: false },
      lastOutcome: null,
    });
  });

  it("cancels confirmation cleanly without calling submit", async () => {
    const fetchPreview = vi.fn(async () => ({ ok: true as const, value: PREVIEW }));
    const submit = vi.fn(async () => ({ ok: true as const, value: EXECUTED }));
    const flow = createRevokeFlow({ fetchPreview, submit });

    await flow.ask("u1", "Deniz K.");
    flow.cancel();

    expect(flow.state.confirming).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("submits once on double confirm, records outcome and notifies onRevoked", async () => {
    const fetchPreview = vi.fn(async () => ({ ok: true as const, value: PREVIEW }));
    const submit = vi.fn(async () => ({ ok: true as const, value: EXECUTED }));
    const onRevoked = vi.fn();
    const flow = createRevokeFlow({ fetchPreview, submit, onRevoked });

    await flow.ask("u1", "Deniz K.");
    await Promise.all([flow.confirm(), flow.confirm()]);

    expect(submit).toHaveBeenCalledTimes(1);
    // What the admin saw travels with the request.
    expect(submit).toHaveBeenCalledWith("u1", {
      reportsCount: 5,
      reviewsCount: 12,
      changesUndone: 2,
      changesManual: 1,
      changesQuarantined: 1,
    });
    expect(onRevoked).toHaveBeenCalledWith(EXECUTED);
    expect(flow.state.confirming).toBeNull();
    expect(flow.state.lastOutcome).toEqual({
      memberId: "u1",
      displayName: "Deniz K.",
      result: { ok: true, value: EXECUTED },
    });
  });

  it("surfaces a failed preview request as an error outcome without opening confirmation", async () => {
    const fetchPreview = vi.fn(async () => ({
      ok: false as const,
      reason: "http" as const,
      status: 429,
      retryAfterSeconds: 20,
    }));
    const submit = vi.fn(async () => ({ ok: true as const, value: EXECUTED }));
    const flow = createRevokeFlow({ fetchPreview, submit });

    await flow.ask("u1", "Deniz K.");

    expect(flow.state.confirming).toBeNull();
    expect(flow.state.lastOutcome).toEqual({
      memberId: "u1",
      displayName: "Deniz K.",
      result: { ok: false, reason: "http", status: 429, retryAfterSeconds: 20 },
    });
  });

  it("answers a revoked member's preview with the manual-look list the server derived", async () => {
    const fetchPreview = vi.fn(async () => ({
      ok: true as const,
      value: { ...PREVIEW, alreadyRevoked: true, reportsCount: 0, reviewsCount: 0, changesUndone: 0 },
    }));
    const flow = createRevokeFlow({ fetchPreview, submit: vi.fn() });

    await flow.ask("u1", "Deniz K.");

    expect(flow.state.confirming).toBeNull();
    expect(flow.state.lastOutcome?.result).toEqual({
      ok: true,
      value: {
        status: "already_revoked",
        reportsReverted: 0,
        reviewsReverted: 0,
        changesUndone: 0,
        changesManual: 1,
        changesQuarantined: 0,
        manualQuestions: PREVIEW.manualQuestions,
      },
    });
  });

  it("on a 409 reopens the confirmation from the body's new counts, with no further request", async () => {
    const NEW = {
      status: "plan_changed" as const,
      reportsCount: 5,
      reviewsCount: 12,
      changesUndone: 0,
      changesManual: 3,
      changesQuarantined: 2,
      manualQuestions: [],
    };
    const fetchPreview = vi.fn(async () => ({ ok: true as const, value: PREVIEW }));
    const submit = vi.fn(async () => ({ ok: true as const, value: NEW as never }));
    const onRevoked = vi.fn();
    const flow = createRevokeFlow({ fetchPreview, submit, onRevoked });

    await flow.ask("u1", "Deniz K.");
    await flow.confirm();

    expect(fetchPreview).toHaveBeenCalledTimes(1); // only the first preview
    expect(onRevoked).not.toHaveBeenCalled();
    expect(flow.state.lastOutcome).toBeNull();
    expect(flow.state.confirming).toMatchObject({
      memberId: "u1",
      countsChanged: true,
      preview: {
        reportsCount: 5,
        reviewsCount: 12,
        changesUndone: 0,
        changesManual: 3,
        changesQuarantined: 2,
      },
    });

    // Confirming again sends the NEW numbers.
    submit.mockResolvedValueOnce({ ok: true, value: EXECUTED } as never);
    await flow.confirm();
    expect(submit).toHaveBeenLastCalledWith("u1", {
      reportsCount: 5,
      reviewsCount: 12,
      changesUndone: 0,
      changesManual: 3,
      changesQuarantined: 2,
    });
  });
});
