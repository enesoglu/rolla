import { describe, expect, it, vi } from "vitest";

import type { SubmitResolveResult } from "../../../../lib/submit-resolve";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../../../tests/support/element-tree";
import { pendingReport, reportsScreen } from "../../../../tests/support/reports-screen";
import { addAnswerConfirmation, pullConfirmation } from "../../confirmations";
import { reportsFocusTarget, type ReportsState } from "./reports-flow";

const RESOLVED: SubmitResolveResult = { ok: true, response: { status: "resolved" } };
const PULLED: SubmitResolveResult = {
  ok: true,
  response: { status: "resolved", closedReportIds: [7, 8, 9] },
};

const REPORTS = [
  pendingReport(7, { userTypedAnswer: "bahar", note: "Bahar da olur." }),
  pendingReport(8, { type: "bad_clue", note: "Anlaşılmıyor." }),
  pendingReport(9),
];
const REJECTED = [{ normalizedAnswer: "yaz", displayText: "Yaz", count: 12 }];

function setup(
  overrides: Partial<Parameters<typeof reportsScreen>[0]> = {},
  answer: SubmitResolveResult = RESOLVED,
) {
  const submit = vi.fn(async () => answer);
  const screen = reportsScreen({ reports: REPORTS, rejectedAnswers: REJECTED, ...overrides }, submit);
  return { submit, ...screen };
}

const toggles = (tree: ReturnType<ReturnType<typeof setup>["render"]>) =>
  findAll(tree, (el) => el.props["aria-expanded"] !== undefined);
const status = (tree: ReturnType<ReturnType<typeof setup>["render"]>) =>
  findAll(tree, (el) => el.props.role === "status");

describe("one report open at a time", () => {
  it("opens the newest pending report, with its buttons, and leaves the others closed", () => {
    const tree = setup().render();

    expect(toggles(tree).map((el) => el.props["aria-expanded"])).toEqual([true, false, false]);
    expect(findAll(tree, buttonLabelled("Reddet"))).toHaveLength(1);
    expect(textOf(tree)).toContain("Bahar da olur.");
    expect(textOf(tree)).not.toContain("Anlaşılmıyor.");
  });

  it("closes the open report when another is opened", () => {
    const s = setup();

    handler(toggles(s.render())[1], "onClick")();

    expect(toggles(s.render()).map((el) => el.props["aria-expanded"])).toEqual([false, true, false]);
    expect(findAll(s.render(), buttonLabelled("Reddet"))).toHaveLength(1);
    expect(s.text()).toContain("Anlaşılmıyor.");
    expect(s.text()).not.toContain("Bahar da olur.");
  });

  it("closes the open report when it is pressed again", () => {
    const s = setup();

    handler(toggles(s.render())[0], "onClick")();

    expect(toggles(s.render()).map((el) => el.props["aria-expanded"])).toEqual([false, false, false]);
  });

  it("acts on the report that is open", async () => {
    const s = setup();
    s.flow.toggle(8);

    s.click("Reddet");
    await s.settled();

    expect(s.submit).toHaveBeenCalledWith(8, "reject", {});
  });

  it("shows a settled report in full, with its status and nothing to press", () => {
    const tree = setup({
      reports: [pendingReport(3, { status: "applied", note: "eski not", resolvedAt: new Date() })],
    }).render();

    expect(textOf(tree)).toContain("Uygulandı");
    expect(textOf(tree)).toContain("eski not");
    expect(textOf(tree)).toContain("Sonuçlandı:");
    expect(findAll(tree, byTag("button"))).toEqual([]);
  });
});

describe("pulling the question", () => {
  it("offers the two buttons and their note once, however many reports wait", () => {
    const s = setup();

    expect(findAll(s.render(), buttonLabelled("Soruyu karantinaya al"))).toHaveLength(1);
    expect(findAll(s.render(), buttonLabelled("Soruyu emekli et"))).toHaveLength(1);
    expect(s.text()).toContain("bekleyen 3 şikâyetinin hepsini");
  });

  it.each([
    ["Soruyu karantinaya al", "quarantined"],
    ["Soruyu emekli et", "retired"],
  ] as const)("%s asks first, then sends the confirmed number once", async (label, target) => {
    const s = setup({}, PULLED);

    s.click(label);
    expect(s.submit).not.toHaveBeenCalled();
    expect(s.dialogText()).toContain(label);
    expect(s.dialogText()).toContain(
      pullConfirmation({ locale: "tr", letter: "i", clue: "Soğuk mevsim", target, closeCount: 3 }),
    );

    // A double click reaches the same rendered button twice, before any re-render.
    const [confirm] = s.confirmButtons();
    handler(confirm, "onClick")();
    handler(confirm, "onClick")();
    expect(s.confirmButtons()).toEqual([]);
    await s.settled();

    expect(s.submit).toHaveBeenCalledTimes(1);
    expect(s.submit).toHaveBeenCalledWith(7, "pull", { status: target, expectedCloseCount: 3 });
  });

  it("keeps the number it asked with when the page is refreshed under the dialog", () => {
    const s = setup();
    s.click("Soruyu emekli et");

    s.refresh([pendingReport(9)]);

    expect(s.dialogText()).toContain("3 bekleyen şikâyet kapanacak");
  });

  it("is not offered when nothing is pending", () => {
    const s = setup({ reports: [pendingReport(1, { status: "rejected" })] });

    expect(s.text()).not.toContain("Soruyu çekmek");
    expect(findAll(s.render(), byTag("button"))).toEqual([]);
  });
});

describe("adding an answer", () => {
  it("offers the typed answer and each rejected answer", () => {
    const tree = setup().render();

    expect(findAll(tree, buttonLabelled("“bahar” (oyuncunun yazdığı)"))).toHaveLength(1);
    expect(findAll(tree, buttonLabelled("“Yaz” (12 kez reddedildi)"))).toHaveLength(1);
  });

  it("leaves out a rejected answer that is the typed one in another spelling", () => {
    const s = setup({
      reports: [pendingReport(7, { userTypedAnswer: "Kaşık" })],
      rejectedAnswers: [
        { normalizedAnswer: "kasik", displayText: "kaşık", count: 6 },
        { normalizedAnswer: "masa", displayText: "maşa", count: 1 },
      ],
    });

    expect(s.text()).toContain("“Kaşık” (oyuncunun yazdığı)");
    expect(s.text()).not.toContain("6 kez reddedildi");
    expect(s.text()).toContain("“maşa” (1 kez reddedildi)");
  });

  it("shows the typed answer as the server will store it, trimmed only, and then sends its source", async () => {
    const s = setup({ reports: [pendingReport(7, { userTypedAnswer: "  Zeytin  Yağı " })] });

    s.click("“  Zeytin  Yağı ” (oyuncunun yazdığı)");
    expect(s.submit).not.toHaveBeenCalled();
    expect(s.exactText()).toBe("Zeytin  Yağı");
    expect(s.dialogText()).toContain(addAnswerConfirmation());
    expect(s.dialogText()).not.toContain("kapanacak");
    const code = findOne(s.render(), byTag("code"));
    expect(String(code.props.className)).toContain("whitespace-pre-wrap");

    await s.confirm();
    expect(s.submit).toHaveBeenCalledWith(7, "add-answer", { source: "typed" });
  });

  it("sends a rejected answer by its normalized form and shows the spelling that is stored", async () => {
    const s = setup({
      rejectedAnswers: [...REJECTED, { normalizedAnswer: "cekic", displayText: "Çekiç", count: 8 }],
    });

    s.click("“Çekiç” (8 kez reddedildi)");
    expect(s.exactText()).toBe("Çekiç");
    await s.confirm();

    expect(s.submit).toHaveBeenCalledWith(7, "add-answer", {
      source: "rejected",
      normalizedAnswer: "cekic",
    });
  });

  it("lets a long unbroken answer shrink and wrap", () => {
    const long = "a".repeat(100);
    const tree = setup({
      reports: [pendingReport(7, { userTypedAnswer: long })],
      rejectedAnswers: [{ normalizedAnswer: "b".repeat(100), displayText: "b".repeat(100), count: 3 }],
    }).render();

    const buttons = findAll(tree, (el) => el.type === "button" && /[ab]{100}/.test(textOf(el)));
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const classes = String(button.props.className).split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(["min-w-0", "max-w-full", "[overflow-wrap:anywhere]"]));
      expect(classes).not.toContain("break-words");
    }
  });
});

describe("the answer of the server", () => {
  it("rejects at once, without asking", async () => {
    const s = setup();

    s.click("Reddet");

    expect(s.confirmButtons()).toEqual([]);
    expect(s.submit).toHaveBeenCalledTimes(1);
    await s.settled();
    expect(s.text()).toContain("Şikâyet sonuçlandırıldı.");
  });

  it("stays readable in its row after the refresh has settled the report", async () => {
    const s = setup();
    s.click("Reddet");
    await s.settled();

    s.refresh([{ ...REPORTS[0], status: "rejected", resolvedAt: new Date() }, REPORTS[1], REPORTS[2]]);

    const [row] = findAll(s.render(), byTag("li"));
    expect(textOf(row)).toContain("Reddedildi");
    expect(textOf(row)).toContain("Şikâyet sonuçlandırıldı.");
    expect(status(s.render())).toHaveLength(1);
    // The next report does not open by itself: a second press would reject it unread.
    expect(findAll(s.render(), buttonLabelled("Reddet"))).toEqual([]);
  });

  it("keeps its place among the row's children, so the element and its focus survive the refresh", async () => {
    const s = setup();
    s.click("Reddet");
    await s.settled();
    const place = () =>
      (findAll(s.render(), byTag("li"))[0].props.children as TreeElement[]).findIndex(
        (child) => child?.props.role === "status",
      );
    const before = place();

    s.refresh([{ ...REPORTS[0], status: "rejected", resolvedAt: new Date() }]);

    expect(before).toBeGreaterThan(-1);
    expect(place()).toBe(before);
  });

  it("stays readable after a pull has settled every report", async () => {
    const s = setup({}, PULLED);
    s.click("Soruyu emekli et");
    await s.confirm();

    s.refresh(REPORTS.map((report) => ({ ...report, status: "applied" as const })));

    expect(s.text()).toContain("Soru çekildi. 3 şikâyet sonuçlandırıldı.");
    expect(s.text()).not.toContain("Soruyu çekmek");
  });

  it("shows nothing before there is an answer, and one answer at a time", async () => {
    const s = setup();
    expect(status(s.render())).toEqual([]);

    s.click("Reddet");
    await s.settled();
    s.flow.toggle(8);
    s.click("Reddet");
    await s.settled();

    expect(status(s.render())).toHaveLength(1);
  });

  it("ignores every action while a request is in flight and marks the buttons", async () => {
    const s = setup();
    s.click("Reddet");

    const buttons = findAll(s.render(), byTag("button")).filter(
      (el) => el.props["aria-expanded"] === undefined,
    );
    expect(buttons.length).toBeGreaterThan(3);
    for (const button of buttons) expect(button.props["aria-disabled"]).toBe(true);
    s.click("Soruyu emekli et");
    s.flow.toggle(8);
    s.click("Reddet");
    await s.settled();

    expect(s.submit).toHaveBeenCalledTimes(1);
    expect(s.submit).toHaveBeenCalledWith(7, "reject", {});
    expect(s.confirmButtons()).toEqual([]);
  });
});

describe("where focus goes", () => {
  /** Runs one step and returns the id that takes focus, checking that it is on the screen. */
  function step(s: ReturnType<typeof setup>, act: () => void): string | null {
    const prev: ReportsState = s.state();
    act();
    const id = reportsFocusTarget(prev, s.state());
    if (id) expect(findAll(s.render(), (el) => el.props.id === id)).toHaveLength(1);
    return id;
  }

  it.each([
    ["Soruyu emekli et", "question-retired"],
    ["Soruyu karantinaya al", "question-quarantined"],
    ["“bahar” (oyuncunun yazdığı)", "report-7-typed"],
    ["“Yaz” (12 kez reddedildi)", "report-7-rejected-yaz"],
  ])("%s: into the dialog on Vazgeç, and back to the button", (label, button) => {
    const s = setup();

    expect(step(s, () => s.click(label))).toBe("confirm-cancel");
    expect(textOf(findOne(s.render(), (el) => el.props.id === "confirm-cancel"))).toBe("Vazgeç");
    expect(step(s, () => s.click("Vazgeç"))).toBe(button);
  });

  it("goes back to the button while the request runs, then to the answer", async () => {
    const s = setup({}, PULLED);
    s.click("Soruyu emekli et");

    expect(step(s, () => s.click("Onayla"))).toBe("question-retired");
    const sending = s.state();
    await s.settled();

    expect(reportsFocusTarget(sending, s.state())).toBe("result-question");
  });

  it("stays where it is when a report is opened", () => {
    const s = setup();

    expect(step(s, () => s.flow.toggle(8))).toBeNull();
  });
});
