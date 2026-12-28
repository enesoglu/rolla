import { describe, expect, it, vi } from "vitest";

import type { AnswerKeyItem } from "../../lib/session";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import {
  INITIAL_ROW_REPORT_STATE,
  REPORT_DONE_MESSAGE,
  REPORT_FAILED_MESSAGE,
  type RowReportState,
} from "./report-controls";
import {
  defaultResultsFilter,
  filterAnswerKey,
  formatDuration,
  ResultsScreen,
  type ReportHandlers,
  type ReportRowRefs,
  type ResultsScreenProps,
} from "./results-screen";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

function isInteractive(el: TreeElement): boolean {
  if (el.props.type === "hidden") return false;
  return (
    ["button", "input", "textarea", "select", "a", "summary"].includes(String(el.type)) ||
    typeof el.props.href === "string" ||
    typeof el.props.onClick === "function" ||
    el.props.tabIndex !== undefined
  );
}

function belowTouchFloor(tree: Parameters<typeof findAll>[0]): string[] {
  return findAll(tree, isInteractive, { expand: true })
    .filter((el) => {
      const classes = classesOf(el);
      return !(classes.includes("min-h-11") && classes.includes("min-w-11"));
    })
    .map((el) => `${String(el.type)}:${JSON.stringify(textOf(el).trim())}`);
}

const SAMPLE_KEY: AnswerKeyItem[] = [
  {
    letter: "i",
    questionId: 101,
    clue: "Kitapların sıralandığı raflı mobilya",
    outcome: "correct",
    submittedAnswer: "kitaplık",
    correctAnswer: "kitaplık",
  },
  {
    letter: "c",
    questionId: 102,
    clue: "Eski evlerde sokağa taşan kafesli çıkma",
    outcome: "wrong",
    submittedAnswer: "cumba",
    correctAnswer: "şahnişin",
  },
  {
    letter: "ş",
    questionId: 103,
    clue: "Yağmurda açılan taşınabilir siper",
    outcome: "passed",
    submittedAnswer: null,
    correctAnswer: "şemsiye",
  },
  {
    letter: "z",
    questionId: 104,
    clue: "Vakit ölçen aygıt",
    outcome: "unanswered",
    submittedAnswer: null,
    correctAnswer: "zamanölçer",
  },
  {
    letter: "k",
    questionId: 105,
    clue: "Kitapların sıralandığı raflı mobilya",
    outcome: "correct",
    submittedAnswer: "raflık",
    correctAnswer: "kitaplık",
  },
];

function makeHandlers(): ReportHandlers {
  return {
    onOpen: vi.fn(),
    onCancel: vi.fn(),
    onTypeChange: vi.fn(),
    onNoteChange: vi.fn(),
    onSend: vi.fn(),
  };
}

function renderResults(overrides: Partial<ResultsScreenProps> = {}) {
  const props: ResultsScreenProps = {
    correctCount: 19,
    wrongCount: 4,
    passCount: 3,
    durationSeconds: 276,
    answerKey: SAMPLE_KEY,
    onPlayAgain: vi.fn(),
    reportHandlers: makeHandlers(),
    ...overrides,
  };
  return { props, tree: ResultsScreen(props) };
}

describe("formatDuration", () => {
  it("formats duration as m:ss", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(276)).toBe("4:36");
    expect(formatDuration(300)).toBe("5:00");
  });
});

describe("filterAnswerKey and defaultResultsFilter", () => {
  it("filters to wrong/passed/unanswered, correct, or all", () => {
    expect(filterAnswerKey(SAMPLE_KEY, "wrong-and-passed").map((i) => i.letter)).toEqual([
      "c",
      "ş",
      "z",
    ]);
    expect(filterAnswerKey(SAMPLE_KEY, "correct").map((i) => i.letter)).toEqual(["i", "k"]);
    expect(filterAnswerKey(SAMPLE_KEY, "all").map((i) => i.letter)).toEqual([
      "i",
      "c",
      "ş",
      "z",
      "k",
    ]);
  });

  it("defaults to 'wrong-and-passed' when misses exist and 'all' on a perfect round", () => {
    expect(defaultResultsFilter(SAMPLE_KEY)).toBe("wrong-and-passed");
    expect(defaultResultsFilter([SAMPLE_KEY[0]])).toBe("all");
  });
});

describe("ResultsScreen — summary, focus, filters and top actions", () => {
  it("shows '19 doğru', '4 yanlış, 3 pas. Süre 4:36.', 'Yeniden oyna' and 'Ana sayfa'", () => {
    const headingRef = { current: null };
    const { props, tree } = renderResults({ headingRef });

    const h1 = findOne(tree, byTag("h1"));
    expect(textOf(h1)).toBe("19 doğru");
    expect(h1.props.tabIndex).toBe(-1);
    expect(h1.props.ref).toBe(headingRef);

    expect(textOf(tree)).toContain("4 yanlış, 3 pas. Süre 4:36.");

    const playAgain = findOne(tree, buttonLabelled("Yeniden oyna"));
    expect(playAgain.props["aria-disabled"]).toBe(false);
    expect(playAgain.props.disabled).toBeUndefined();
    handler(playAgain, "onClick")();
    expect(props.onPlayAgain).toHaveBeenCalledTimes(1);

    const homeLinks = findAll(tree, (el) => el.props.href === "/");
    expect(homeLinks).toHaveLength(1);
    expect(textOf(homeLinks[0])).toBe("Ana sayfa");

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("renders filter tabs with a dedicated group label and filters rows to wrong and passed or correct", () => {
    const onFilterChange = vi.fn();
    const wrongPassed = renderResults({ filter: "wrong-and-passed", onFilterChange }).tree;
    expect(findAll(wrongPassed, byTag("li"))).toHaveLength(3);

    const filterGroup = findOne(wrongPassed, (el) => el.props.role === "group");
    expect(filterGroup.props["aria-label"]).toBe("Sonuçları filtrele");

    const wpBtn = findOne(wrongPassed, buttonLabelled("Yanlış ve pas"));
    const correctBtn = findOne(wrongPassed, buttonLabelled("Doğru"));
    const allBtn = findOne(wrongPassed, buttonLabelled("Hepsi"));
    expect(wpBtn.props["aria-pressed"]).toBe(true);
    expect(correctBtn.props["aria-pressed"]).toBe(false);

    handler(correctBtn, "onClick")();
    expect(onFilterChange).toHaveBeenCalledWith("correct");
    handler(allBtn, "onClick")();
    expect(onFilterChange).toHaveBeenCalledWith("all");

    const onlyCorrect = renderResults({ filter: "correct" }).tree;
    expect(findAll(onlyCorrect, byTag("li"))).toHaveLength(2);
    expect(belowTouchFloor(wrongPassed)).toEqual([]);
  });

  it("sets 'Yeniden oyna' aria-disabled and swallows double taps while starting a new game", () => {
    const { props, tree } = renderResults({ playAgainBusy: true });
    const playAgain = findOne(tree, buttonLabelled("Yeniden oyna"));

    expect(playAgain.props["aria-disabled"]).toBe(true);
    expect(playAgain.props.disabled).toBeUndefined();
    handler(playAgain, "onClick")();
    expect(props.onPlayAgain).not.toHaveBeenCalled();
  });
});

describe("ResultsScreen — rows, plate state marks and outcome words", () => {
  it("renders status plate, screen-reader outcome word and copy per row; rows are not buttons", () => {
    const { tree } = renderResults();
    const rows = findAll(tree, byTag("li"));

    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.props.onClick).toBeUndefined();
      expect(row.props.role).toBeUndefined();
      expect(row.props.tabIndex).toBeUndefined();
      expect(classesOf(row)).toContain("border-t");
    }

    const [correctRow, wrongRow, passedRow, unansweredRow] = rows;
    const correctPlate = findOne(correctRow, (el) => el.props["data-state"] !== undefined);
    expect(correctPlate.props["data-state"]).toBe("correct");
    expect(findOne(correctPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "tick",
    );
    expect(textOf(correctPlate)).toBe("İ, doğru");
    expect(textOf(correctRow)).toContain("kitaplık");
    expect(textOf(correctRow)).toContain("Kitapların sıralandığı raflı mobilya");
    expect(textOf(correctRow)).not.toContain("Sen:");

    const wrongPlate = findOne(wrongRow, (el) => el.props["data-state"] !== undefined);
    expect(wrongPlate.props["data-state"]).toBe("wrong");
    expect(findOne(wrongPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "diagonal",
    );
    expect(textOf(wrongPlate)).toBe("C, yanlış");
    expect(textOf(wrongRow)).toContain("şahnişin");
    expect(textOf(wrongRow)).toContain("Sen: cumba");

    const passedPlate = findOne(passedRow, (el) => el.props["data-state"] !== undefined);
    expect(passedPlate.props["data-state"]).toBe("passed");
    expect(findOne(passedPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "hollow-dot",
    );
    expect(textOf(passedPlate)).toBe("Ş, pas geçildi");
    expect(textOf(passedRow)).toContain("şemsiye");
    expect(textOf(passedRow)).toContain("Pas geçtin");

    const unansweredPlate = findOne(unansweredRow, (el) => el.props["data-state"] !== undefined);
    expect(unansweredPlate.props["data-state"]).toBe("idle");
    expect(findAll(unansweredPlate, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
    expect(textOf(unansweredPlate)).toBe("Z, cevapsız");
    expect(textOf(unansweredRow)).toContain("zamanölçer");
    expect(textOf(unansweredRow)).toContain("Cevapsız");
    expect(textOf(unansweredRow)).not.toContain("Yetişmedi");

    const alternativeRow = rows[4];
    const alternativePlate = findOne(alternativeRow, (el) => el.props["data-state"] !== undefined);
    expect(alternativePlate.props["data-state"]).toBe("correct");
    expect(textOf(alternativeRow)).toContain("kitaplık");
    expect(textOf(alternativeRow)).toContain("Sen: raflık");
  });

  it("omits 'Sen: …' on a correct row that matches the canonical answer", () => {
    const { tree } = renderResults();
    const [correctRow] = findAll(tree, byTag("li"));

    expect(textOf(correctRow)).toContain("kitaplık");
    expect(textOf(correctRow)).not.toContain("Sen:");
  });
});

describe("ResultsScreen — row focus targets and accessible names", () => {
  it("labels the report flag button with its row's letter for screen readers", () => {
    const { tree } = renderResults();
    const rows = findAll(tree, byTag("li"));

    const bildir = findOne(rows[1], buttonLabelled("Bildir"));
    expect(bildir.props["aria-label"]).toBe("Bildir: C");
  });

  it("attaches refs to the right targets: trigger when closed, first radio in report panel, focusable thanks when sent", () => {
    const triggerRef: { current: HTMLButtonElement | null } = { current: null };
    const firstOptionRef: { current: HTMLInputElement | null } = { current: null };
    const thanksRef: { current: HTMLParagraphElement | null } = { current: null };
    const reportRefs: ReportRowRefs = {
      trigger: () => triggerRef,
      firstOption: () => firstOptionRef,
      thanks: () => thanksRef,
    };

    const openReports: Record<number, RowReportState> = {
      102: {
        ...INITIAL_ROW_REPORT_STATE,
        open: true,
        type: "alt_answer_valid",
        note: "sözlükte var",
      },
      103: {
        ...INITIAL_ROW_REPORT_STATE,
        done: true,
      },
    };

    const { tree } = renderResults({ reports: openReports, reportRefs });
    const rows = findAll(tree, byTag("li"));

    // Closed row: report button holds the return focus target on cancel.
    expect(findOne(rows[0], buttonLabelled("Bildir")).props.ref).toBe(triggerRef);

    // Open report panel (desktop non-modal region): first radio holds focus target; others do not.
    const panel = findOne(tree, (el) => el.props.role === "region");
    expect(panel.props["aria-modal"]).toBeUndefined();
    const radios = findAll(panel, (el) => el.type === "input" && el.props.type === "radio");
    expect(radios[0].props.ref).toBe(firstOptionRef);
    expect(radios.slice(1).every((r) => r.props.ref === undefined)).toBe(true);

    // Sent row: thank-you text is focusable and holds the focus target.
    const thanks = findOne(rows[2], (el) => textOf(el).trim() === REPORT_DONE_MESSAGE);
    expect(thanks.props.tabIndex).toBe(-1);
    expect(thanks.props.ref).toBe(thanksRef);
  });
});

describe("ResultsScreen — report panel (desktop non-modal) and bottom sheet (phone modal)", () => {
  it("opens non-modal side panel on desktop leaving the list interactive, and modal inert sheet on phone", () => {
    const reportHandlers = makeHandlers();
    const closed = renderResults({ reportHandlers });
    const closedRows = findAll(closed.tree, byTag("li"));

    handler(findOne(closedRows[1], buttonLabelled("Bildir")), "onClick")();
    expect(reportHandlers.onOpen).toHaveBeenCalledWith(102);

    const openReports: Record<number, RowReportState> = {
      102: {
        ...INITIAL_ROW_REPORT_STATE,
        open: true,
        type: "alt_answer_valid",
        note: "sözlükte var",
        failed: true,
      },
      103: {
        ...INITIAL_ROW_REPORT_STATE,
        done: true,
      },
    };

    // Desktop (reportModal = false): non-modal region, background is NOT inert.
    const desktopOpened = renderResults({ reports: openReports, reportHandlers, reportModal: false });
    const rows = findAll(desktopOpened.tree, byTag("li"));

    expect(findAll(desktopOpened.tree, (el) => el.props.inert === true)).toEqual([]);
    expect(findAll(rows[0], buttonLabelled("Bildir"))).toHaveLength(1);
    expect(findAll(rows[1], buttonLabelled("Bildir"))).toEqual([]);

    const panel = findOne(desktopOpened.tree, (el) => el.props.role === "region");
    expect(panel.props["aria-modal"]).toBeUndefined();
    expect(textOf(panel)).toContain("Bu soruda ne yanlış?");
    const radios = findAll(panel, (el) => el.type === "input" && el.props.type === "radio");
    expect(radios).toHaveLength(4);
    expect(findAll(panel, byTag("textarea"))).toHaveLength(1);
    expect(textOf(panel)).toContain(REPORT_FAILED_MESSAGE);

    handler(findOne(panel, buttonLabelled("Bildir")), "onClick")();
    expect(reportHandlers.onSend).toHaveBeenCalledWith(SAMPLE_KEY[1]);

    // Row 2 sent: thank-you message stays in the row's text column
    expect(findAll(rows[2], buttonLabelled("Bildir"))).toEqual([]);
    const doneColumn = findOne(
      rows[2],
      (el) => String(el.type) === "div" && classesOf(el).includes("flex-1"),
    );
    expect(textOf(doneColumn)).toContain(REPORT_DONE_MESSAGE);
    expect(belowTouchFloor(desktopOpened.tree)).toEqual([]);

    // Phone (reportModal = true): modal dialog sheet, background IS inert.
    const dialogRef = { current: null };
    const phoneOpened = renderResults({
      reports: openReports,
      reportHandlers,
      reportModal: true,
      reportDialogRef: dialogRef,
    });
    expect(findAll(phoneOpened.tree, (el) => el.props.inert === true)).toHaveLength(1);
    const sheet = findOne(phoneOpened.tree, (el) => el.props.role === "dialog");
    expect(sheet.props["aria-modal"]).toBe("true");
    expect(sheet.props.ref).toBe(dialogRef);
    expect(belowTouchFloor(phoneOpened.tree)).toEqual([]);
  });
});

describe("ResultsScreen — guests", () => {
  it("shows no report buttons and one sign-in link instead", () => {
    const { tree } = renderResults({ canReport: false });
    expect(
      findAll(
        tree,
        (el) =>
          typeof el.props["aria-label"] === "string" &&
          String(el.props["aria-label"]).startsWith("Bildir"),
        { expand: true },
      ),
    ).toEqual([]);
    const signIn = findAll(tree, (el) => el.props.href === "/login", { expand: true });
    expect(signIn).toHaveLength(1);
    expect(textOf(signIn[0])).toBe("Bildirmek için giriş yap");
  });

  it("says it in English in the English game and preserves ?lang=en on home and login links", () => {
    const { tree } = renderResults({ canReport: false, locale: "en" });
    const signIn = findAll(tree, (el) => el.props.href === "/login?lang=en", { expand: true });
    expect(signIn).toHaveLength(1);
    expect(textOf(signIn[0])).toBe("Sign in to report a clue");

    const homeLinks = findAll(tree, (el) => el.props.href === "/?lang=en", { expand: true });
    expect(homeLinks.length).toBeGreaterThanOrEqual(2);
    const filterGroup = findOne(tree, (el) => el.props.role === "group");
    expect(filterGroup.props["aria-label"]).toBe("Filter results");
  });

  it("keeps the report buttons for signed-in players", () => {
    const { tree } = renderResults();
    expect(findAll(tree, (el) => el.props.href === "/login", { expand: true })).toEqual([]);
  });
});
