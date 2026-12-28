import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { submitResolve } from "../../../../lib/submit-resolve";
import { buttonLabelled, findOne, handler } from "../../../../tests/support/element-tree";
import { pendingReport, reportsScreen } from "../../../../tests/support/reports-screen";
import { handleDialogKeyDown } from "../../confirm-dialog";

/**
 * "If the confirmation is cancelled, no request goes out." Checked as low as it
 * can be: the real flow, the real submitResolve and the real view, with the
 * global `fetch` replaced by a spy that would record any request at all.
 */

const fetchSpy = vi.fn();

beforeEach(() => {
  fetchSpy.mockReset();
  fetchSpy.mockImplementation(
    async () =>
      new Response(JSON.stringify({ status: "resolved", closedReportIds: [7] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function panel() {
  return reportsScreen(
    {
      reports: [pendingReport(7, { userTypedAnswer: "bahar" }), pendingReport(8), pendingReport(9)],
      rejectedAnswers: [{ normalizedAnswer: "cekic", displayText: "Çekiç", count: 8 }],
    },
    submitResolve,
  );
}

/** Every button that opens a confirmation. */
const ASKING_BUTTONS = [
  "Soruyu karantinaya al",
  "Soruyu emekli et",
  "“bahar” (oyuncunun yazdığı)",
  "“Çekiç” (8 kez reddedildi)",
] as const;

describe("nothing is sent when a confirmation is cancelled", () => {
  it.each(ASKING_BUTTONS)("%s, then Vazgeç: no request at all", (label) => {
    const p = panel();

    p.click(label);
    expect(p.confirmButtons()).toHaveLength(1);
    p.click("Vazgeç");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(p.confirmButtons()).toEqual([]);
  });

  it.each(ASKING_BUTTONS)("%s, then Escape: no request at all", (label) => {
    const p = panel();

    p.click(label);
    handleDialogKeyDown({ key: "Escape", shiftKey: false, preventDefault: () => {} }, null, p.flow.cancel);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(p.confirmButtons()).toEqual([]);
  });

  it.each(ASKING_BUTTONS)("%s alone, before anything is confirmed: no request", (label) => {
    const p = panel();

    p.click(label);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("asking about one action and then another, then cancelling: no request", () => {
    const p = panel();

    p.click("Soruyu karantinaya al");
    p.click("“Çekiç” (8 kez reddedildi)");
    p.click("Soruyu emekli et");
    p.click("Vazgeç");

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a Confirm button that was already on screen does nothing once the confirmation is cancelled", async () => {
    const p = panel();
    p.click("Soruyu karantinaya al");
    const staleConfirm = findOne(p.render(), buttonLabelled("Onayla"));

    p.click("Vazgeç");
    handler(staleConfirm, "onClick")();
    await p.settled();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cancelling with nothing to cancel sends nothing", () => {
    const p = panel();

    const before = p.state();
    p.flow.cancel();
    p.flow.cancel();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(p.state()).toEqual(before);
  });

  it("leaves the panel as it was: not busy, no answer to show", () => {
    const p = panel();

    p.click("Soruyu emekli et");
    p.click("Vazgeç");

    expect(p.state()).toMatchObject({ busy: false, confirming: null, lastResult: null });
  });

  it("does not spoil the next attempt: ask, cancel, ask again, confirm sends exactly one request", async () => {
    const p = panel();
    p.click("Soruyu karantinaya al");
    p.click("Vazgeç");
    expect(fetchSpy).not.toHaveBeenCalled();

    p.click("Soruyu emekli et");
    await p.confirm();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/moderation/reports/7/pull");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      status: "retired",
      expectedCloseCount: 3,
    });
  });

  it("does not resend an answered request when Vazgeç is clicked afterwards", async () => {
    const p = panel();
    p.click("Soruyu karantinaya al");
    await p.confirm();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    p.flow.cancel();
    await p.flow.confirm();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("the spy would notice a request (so the tests above mean something)", () => {
  it("Reddet sends at once, with no confirmation", async () => {
    const p = panel();

    p.click("Reddet");
    await p.settled();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/moderation/reports/7/reject");
  });

  it("confirming an added answer sends it", async () => {
    const p = panel();
    p.click("“Çekiç” (8 kez reddedildi)");

    await p.confirm();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/moderation/reports/7/add-answer");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      source: "rejected",
      normalizedAnswer: "cekic",
    });
  });
});
