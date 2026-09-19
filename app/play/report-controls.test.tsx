import { describe, expect, it, vi } from "vitest";

import { reportType } from "../../db/schema";
import { NOTE_MAX_LENGTH } from "../../lib/report-note";
import { buttonLabelled, byTag, findAll, findOne, handler } from "../../tests/support/element-tree";
import {
  buildReportRequest,
  NOTE_PLACEHOLDERS,
  REPORT_LABELS,
  ReportForm,
  reportOptions,
  type ReportFormProps,
} from "./report-controls";

const ALL_TYPES = [...reportType.enumValues];

function form(overrides: Partial<ReportFormProps> = {}) {
  const props: ReportFormProps = {
    questionId: 11,
    options: ALL_TYPES,
    type: null,
    note: "",
    sending: false,
    failed: false,
    onTypeChange: vi.fn(),
    onNoteChange: vi.fn(),
    onSend: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  return { props, tree: ReportForm(props) };
}

describe("reportOptions", () => {
  it("offers all four types to a player who typed a wrong answer", () => {
    expect(reportOptions({ outcome: "wrong", submittedAnswer: "kedi" }).sort()).toEqual(
      [...ALL_TYPES].sort(),
    );
  });

  it("does not offer 'my answer was right too' when there was no answer to defend", () => {
    for (const item of [
      { outcome: "passed", submittedAnswer: null },
      { outcome: "unanswered", submittedAnswer: null },
      { outcome: "correct", submittedAnswer: "kedi" },
      { outcome: "wrong", submittedAnswer: "" },
      { outcome: "wrong", submittedAnswer: null },
    ] as const) {
      const options = reportOptions(item);

      expect(options, JSON.stringify(item)).not.toContain("alt_answer_valid");
      expect(options).toHaveLength(ALL_TYPES.length - 1);
    }
  });

  it("has a label for every report type", () => {
    expect(Object.keys(REPORT_LABELS).sort()).toEqual([...ALL_TYPES].sort());
  });
});

describe("buildReportRequest", () => {
  it.each(ALL_TYPES)("sends the note along for %s", (type) => {
    expect(buildReportRequest({ sessionId: 3, questionId: 11, type, note: "because" })).toEqual({
      sessionId: 3,
      questionId: 11,
      type,
      note: "because",
    });
  });

  it.each(ALL_TYPES)("leaves a blank note out for %s", (type) => {
    for (const note of ["", "   ", "\n"]) {
      expect(buildReportRequest({ sessionId: 3, questionId: 11, type, note }).note).toBeUndefined();
    }
  });
});

describe("ReportForm — the note field", () => {
  it.each(ALL_TYPES)("shows an optional note field once %s is chosen", (type) => {
    const { tree } = form({ type });

    const notes = findAll(tree, byTag("textarea"));
    expect(notes).toHaveLength(1);
    expect(notes[0].props.maxLength).toBe(NOTE_MAX_LENGTH);
    expect(notes[0].props["aria-label"]).toContain("isteğe bağlı");
    expect(notes[0].props.placeholder).toContain("isteğe bağlı");
  });

  it.each(ALL_TYPES)("never makes the note required for %s", (type) => {
    const [note] = findAll(form({ type }).tree, byTag("textarea"));

    expect(note.props.required).toBeUndefined();
    expect(note.props["aria-required"]).toBeUndefined();
  });

  it("shows no note field before a type is chosen", () => {
    expect(findAll(form({ type: null }).tree, byTag("textarea"))).toEqual([]);
  });

  it("passes what the player types on to the form's state", () => {
    const { props, tree } = form({ type: "alt_answer_valid" });
    const [note] = findAll(tree, byTag("textarea"));

    handler(note, "onChange")({ target: { value: "the clue fits both" } });

    expect(props.onNoteChange).toHaveBeenCalledWith("the clue fits both");
  });

  it("shows the note that has been typed", () => {
    const [note] = findAll(form({ type: "wrong_answer", note: "typed so far" }).tree, byTag("textarea"));

    expect(note.props.value).toBe("typed so far");
  });
});

describe("NOTE_PLACEHOLDERS", () => {
  it("has a placeholder for every report type", () => {
    expect(Object.keys(NOTE_PLACEHOLDERS).sort()).toEqual([...ALL_TYPES].sort());
  });

  it.each(ALL_TYPES)("says the note is optional for %s", (type) => {
    expect(NOTE_PLACEHOLDERS[type]).toContain("isteğe bağlı");
  });

  it("tells a player defending their own answer that it is already saved, not to type it again", () => {
    const text = NOTE_PLACEHOLDERS.alt_answer_valid;

    expect(text).toContain("zaten kaydettik");
    expect(text).toContain("tekrar yazma");
    expect(text).toContain("Neden kabul edilmeliydi?");
  });

  it("asks the question that fits each type", () => {
    expect(NOTE_PLACEHOLDERS.wrong_answer).toContain("neden yanlış");
    expect(NOTE_PLACEHOLDERS.bad_clue).toContain("ne sorunlu");
    expect(NOTE_PLACEHOLDERS.inappropriate).toContain("ne sorunlu");
  });

  it.each(ALL_TYPES)("is what the note field shows and announces for %s", (type) => {
    const [note] = findAll(form({ type }).tree, byTag("textarea"));

    expect(note.props.placeholder).toBe(NOTE_PLACEHOLDERS[type]);
    expect(note.props["aria-label"]).toBe(NOTE_PLACEHOLDERS[type]);
  });

  it("keeps the alt_answer_valid guidance out of the other types", () => {
    for (const type of ALL_TYPES.filter((t) => t !== "alt_answer_valid")) {
      expect(NOTE_PLACEHOLDERS[type], type).not.toContain("zaten kaydettik");
    }
  });
});

describe("ReportForm — the rest of the form still works", () => {
  it("offers one radio per option and reports the chosen type", () => {
    const { props, tree } = form({ options: ["bad_clue", "wrong_answer"] });
    const radios = findAll(tree, (el) => el.type === "input" && el.props.type === "radio");

    expect(radios).toHaveLength(2);
    handler(radios[1], "onChange")();
    expect(props.onTypeChange).toHaveBeenCalledWith("wrong_answer");
  });

  it("marks the chosen type", () => {
    const radios = findAll(
      form({ type: "bad_clue" }).tree,
      (el) => el.type === "input" && el.props.type === "radio",
    );

    expect(radios.map((r) => r.props.checked)).toEqual(
      ALL_TYPES.map((t) => t === "bad_clue"),
    );
  });

  it("cannot be sent until a type is chosen, nor while sending", () => {
    expect(findOne(form({ type: null }).tree, buttonLabelled("Gönder")).props.disabled).toBe(true);
    expect(findOne(form({ type: "bad_clue" }).tree, buttonLabelled("Gönder")).props.disabled).toBe(false);
    expect(
      findOne(form({ type: "bad_clue", sending: true }).tree, buttonLabelled("Gönder")).props.disabled,
    ).toBe(true);
  });

  it("sends and cancels through its buttons", () => {
    const { props, tree } = form({ type: "bad_clue" });

    handler(findOne(tree, buttonLabelled("Gönder")), "onClick")();
    handler(findOne(tree, buttonLabelled("Vazgeç")), "onClick")();

    expect(props.onSend).toHaveBeenCalledTimes(1);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("says so when sending failed", () => {
    const { tree } = form({ type: "bad_clue", failed: true });

    expect(JSON.stringify(tree)).toContain("Gönderilemedi");
    expect(JSON.stringify(form({ type: "bad_clue" }).tree)).not.toContain("Gönderilemedi");
  });
});
