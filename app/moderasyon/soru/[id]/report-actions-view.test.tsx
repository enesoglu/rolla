import { describe, expect, it, vi } from "vitest";

import { createResolveFlow, type ResolveFlowState } from "../../../../lib/resolve-flow";
import type { SubmitResolveResult } from "../../../../lib/submit-resolve";
import { buttonLabelled, byTag, findAll, findOne, handler, textOf } from "../../../../tests/support/element-tree";
import { pullConfirmation } from "../../confirmations";
import { ReportActionsView, type ReportActionsViewProps } from "./report-actions-view";

const IDLE: ResolveFlowState = { busy: false, confirming: null, lastResult: null };

function setup(overrides: Partial<ReportActionsViewProps> = {}) {
  const flow = { run: vi.fn(), ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() };
  const props: ReportActionsViewProps = {
    state: IDLE,
    flow,
    question: { letter: "i", clue: "Soğuk mevsim" },
    pendingCount: 3,
    typedAnswer: "bahar",
    rejectedAnswers: [{ normalizedAnswer: "yaz", displayText: "Yaz", count: 12 }],
    ...overrides,
  };
  return { flow, props, tree: ReportActionsView(props) };
}

const click = (tree: ReturnType<typeof ReportActionsView>, label: string) =>
  handler(findOne(tree, buttonLabelled(label)), "onClick")();

describe("ReportActionsView — the pull buttons ask first", () => {
  it("asks for confirmation when 'Soruyu karantinaya al' is clicked, and does not run anything", () => {
    const { flow, tree } = setup({ pendingCount: 3 });

    click(tree, "Soruyu karantinaya al");

    expect(flow.ask).toHaveBeenCalledWith({ kind: "pull", target: "quarantined", closeCount: 3 });
    expect(flow.run).not.toHaveBeenCalled();
    expect(flow.confirm).not.toHaveBeenCalled();
  });

  it("asks for confirmation when 'Soruyu emekli et' is clicked, and does not run anything", () => {
    const { flow, tree } = setup({ pendingCount: 1 });

    click(tree, "Soruyu emekli et");

    expect(flow.ask).toHaveBeenCalledWith({ kind: "pull", target: "retired", closeCount: 1 });
    expect(flow.run).not.toHaveBeenCalled();
  });

  it("puts the number of pending reports it shows into what it asks to confirm", () => {
    for (const pendingCount of [1, 2, 5]) {
      const { flow, tree } = setup({ pendingCount });

      click(tree, "Soruyu emekli et");

      expect(flow.ask).toHaveBeenCalledWith(expect.objectContaining({ closeCount: pendingCount }));
    }
  });
});

describe("ReportActionsView — Reject stays one click", () => {
  it("runs at once, without asking", () => {
    const { flow, tree } = setup();

    click(tree, "Reddet");

    expect(flow.run).toHaveBeenCalledWith("reject");
    expect(flow.ask).not.toHaveBeenCalled();
  });
});

describe("ReportActionsView — the confirmation panel", () => {
  const confirming = { kind: "pull", target: "retired", closeCount: 2 } as const;

  it("is not shown when nothing is waiting for confirmation", () => {
    const { tree } = setup();

    expect(findAll(tree, (el) => el.props["aria-label"] === "Onay")).toEqual([]);
    expect(findAll(tree, buttonLabelled("Onayla"))).toEqual([]);
  });

  it("says which question, which status and how many reports close", () => {
    const { tree } = setup({ state: { ...IDLE, confirming } });

    const [panel] = findAll(tree, (el) => el.props["aria-label"] === "Onay");
    expect(textOf(panel)).toContain(
      pullConfirmation({ letter: "i", clue: "Soğuk mevsim", target: "retired", closeCount: 2 }),
    );
    expect(textOf(panel)).toContain("“İ — Soğuk mevsim”");
    expect(textOf(panel)).toContain("“Emekli”");
    expect(textOf(panel)).toContain("2 bekleyen şikâyet kapanacak");
  });

  it("shows the number it was asked with, not the page's current count", () => {
    const { tree } = setup({ pendingCount: 9, state: { ...IDLE, confirming: { ...confirming, closeCount: 2 } } });

    const [panel] = findAll(tree, (el) => el.props["aria-label"] === "Onay");
    expect(textOf(panel)).toContain("2 bekleyen şikâyet kapanacak");
    expect(textOf(panel)).not.toContain("9 bekleyen");
  });

  it("confirms through 'Onayla' and cancels through 'Vazgeç'", () => {
    const { flow, tree } = setup({ state: { ...IDLE, confirming } });

    click(tree, "Onayla");
    click(tree, "Vazgeç");

    expect(flow.confirm).toHaveBeenCalledTimes(1);
    expect(flow.cancel).toHaveBeenCalledTimes(1);
    expect(flow.run).not.toHaveBeenCalled();
  });

  it("marks its buttons as disabled while a request is in flight", () => {
    const { tree } = setup({ state: { busy: true, confirming, lastResult: null } });

    expect(findOne(tree, buttonLabelled("Onayla")).props["aria-disabled"]).toBe(true);
  });
});

describe("ReportActionsView — what the server answered", () => {
  it("shows the answer to the last request", () => {
    const lastResult: SubmitResolveResult = {
      ok: true,
      response: { status: "resolved", closedReportIds: [1, 2] },
    };
    const { tree } = setup({ state: { ...IDLE, lastResult } });

    expect(textOf(tree)).toContain("Soru çekildi. 2 şikâyet sonuçlandırıldı.");
  });

  it("shows nothing when there is no answer yet", () => {
    expect(findAll(setup().tree, (el) => el.props.role === "status")).toEqual([]);
  });
});

describe("ReportActionsView — the rest", () => {
  it("keeps the answer buttons: one for the typed answer, one per rejected answer", () => {
    const { tree } = setup();

    expect(findAll(tree, buttonLabelled("“bahar” (oyuncunun yazdığı)"))).toHaveLength(1);
    expect(findAll(tree, buttonLabelled("“Yaz” (12 kez reddedildi)"))).toHaveLength(1);
  });

  it("marks every button as disabled while a request is in flight", () => {
    const { tree } = setup({ state: { ...IDLE, busy: true } });

    for (const button of findAll(tree, byTag("button"))) {
      expect(button.props["aria-disabled"]).toBe(true);
    }
  });

  it("tells the moderator how many reports pulling the question closes", () => {
    expect(textOf(setup({ pendingCount: 4 }).tree)).toContain("bekleyen 4 şikâyetinin hepsini");
  });
});

describe("ReportActionsView with the real flow — nothing is sent until Onayla is clicked", () => {
  const PULLED: SubmitResolveResult = { ok: true, response: { status: "resolved", closedReportIds: [1] } };

  function wired(pendingCount = 3) {
    const submit = vi.fn(async () => PULLED);
    let state: ResolveFlowState = IDLE;
    const flow = createResolveFlow({ submit }, (next) => {
      state = next;
    });
    const render = () =>
      ReportActionsView({
        state,
        flow,
        question: { letter: "i", clue: "Soğuk mevsim" },
        pendingCount,
        typedAnswer: null,
        rejectedAnswers: [],
      });
    return { submit, render };
  }

  it("clicking the pull button sends nothing and shows the confirmation", () => {
    const { submit, render } = wired(3);

    click(render(), "Soruyu karantinaya al");

    expect(submit).not.toHaveBeenCalled();
    expect(textOf(render())).toContain("3 bekleyen şikâyet kapanacak");
  });

  it("clicking Onayla then sends the pull with the confirmed count, once", async () => {
    const { submit, render } = wired(3);
    click(render(), "Soruyu karantinaya al");

    // A double click reaches the same rendered button twice, before any re-render.
    const panel = render();
    click(panel, "Onayla");
    click(panel, "Onayla");
    await Promise.resolve();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("pull", { status: "quarantined", expectedCloseCount: 3 });
  });

  it("removes the panel as soon as Onayla is clicked, so there is nothing left to click again", () => {
    const { render } = wired(3);
    click(render(), "Soruyu karantinaya al");

    click(render(), "Onayla");

    expect(findAll(render(), buttonLabelled("Onayla"))).toEqual([]);
  });

  it("clicking Vazgeç sends nothing, ever, and the panel goes away", async () => {
    const { submit, render } = wired(3);
    click(render(), "Soruyu emekli et");

    click(render(), "Vazgeç");

    expect(submit).not.toHaveBeenCalled();
    expect(findAll(render(), buttonLabelled("Onayla"))).toEqual([]);
  });
});
