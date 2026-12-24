import { describe, expect, it, vi } from "vitest";

import { reportType } from "../../db/schema";
import { NOTE_MAX_LENGTH } from "../../lib/report-note";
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
  buildReportRequest,
  NOTE_PLACEHOLDERS,
  postReport,
  REPORT_FAILED_MESSAGE,
  REPORT_LABELS,
  ReportForm,
  reportOptions,
  type ReportFormProps,
} from "./report-controls";
import { rateLimitedMessage } from "../../lib/resolve-answer";

const ALL_TYPES = [...reportType.enumValues];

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
    const [note] = findAll(
      form({ type: "wrong_answer", note: "typed so far" }).tree,
      byTag("textarea"),
    );

    expect(note.props.value).toBe("typed so far");
  });

  it("gives the placeholder the muted colour and gap-sm space between the note and the buttons", () => {
    const { tree } = form({ type: "bad_clue" });
    const [note] = findAll(tree, byTag("textarea"));

    expect(classesOf(note)).toContain("placeholder:text-muted");
    // Note and buttons are direct children of the root: gap-sm separates them.
    expect(classesOf(tree)).toContain("gap-sm");
  });
});

describe("NOTE_PLACEHOLDERS", () => {
  it("has a placeholder for every report type", () => {
    expect(Object.keys(NOTE_PLACEHOLDERS).sort()).toEqual([...ALL_TYPES].sort());
  });

  it.each(ALL_TYPES)("says the note is optional for %s", (type) => {
    expect(NOTE_PLACEHOLDERS[type]).toContain("isteğe bağlı");
  });

  it("tells a player defending their own answer that it is already saved, so the note is for why", () => {
    const text = NOTE_PLACEHOLDERS.alt_answer_valid;

    expect(text).toContain("Neden doğru olmalıydı?");
    expect(text).toContain("cevabın kayıtlı");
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
      expect(NOTE_PLACEHOLDERS[type], type).not.toContain("kayıtlı");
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

  it("carries the opening focus target on the first option only", () => {
    const firstOptionRef: { current: HTMLInputElement | null } = { current: null };
    const { tree } = form({ options: ["bad_clue", "wrong_answer"], firstOptionRef });
    const radios = findAll(tree, (el) => el.type === "input" && el.props.type === "radio");

    expect(radios[0].props.ref).toBe(firstOptionRef);
    expect(radios[1].props.ref).toBeUndefined();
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

  it("uses aria-disabled and handler guards instead of disabled before a type is chosen and while sending", () => {
    const untyped = form({ type: null });
    const untypedSend = findOne(untyped.tree, buttonLabelled("Bildir"));
    const untypedCancel = findOne(untyped.tree, buttonLabelled("Vazgeç"));
    expect(untypedSend.props["aria-disabled"]).toBe(true);
    expect(untypedSend.props.disabled).toBeUndefined();
    expect(untypedCancel.props["aria-disabled"]).toBe(false);
    expect(untypedCancel.props.disabled).toBeUndefined();
    handler(untypedSend, "onClick")();
    expect(untyped.props.onSend).not.toHaveBeenCalled();

    const ready = form({ type: "bad_clue" });
    const readySend = findOne(ready.tree, buttonLabelled("Bildir"));
    expect(readySend.props["aria-disabled"]).toBe(false);
    expect(readySend.props.disabled).toBeUndefined();

    const inflight = form({ type: "bad_clue", sending: true });
    const inflightSend = findOne(inflight.tree, buttonLabelled("Bildir"));
    const inflightCancel = findOne(inflight.tree, buttonLabelled("Vazgeç"));
    expect(inflightSend.props["aria-disabled"]).toBe(true);
    expect(inflightSend.props.disabled).toBeUndefined();
    expect(inflightCancel.props["aria-disabled"]).toBe(true);
    expect(inflightCancel.props.disabled).toBeUndefined();

    handler(inflightSend, "onClick")();
    handler(inflightCancel, "onClick")();
    expect(inflight.props.onSend).not.toHaveBeenCalled();
    expect(inflight.props.onCancel).not.toHaveBeenCalled();
  });

  it("sends and cancels through its buttons", () => {
    const { props, tree } = form({ type: "bad_clue" });

    handler(findOne(tree, buttonLabelled("Bildir")), "onClick")();
    handler(findOne(tree, buttonLabelled("Vazgeç")), "onClick")();

    expect(props.onSend).toHaveBeenCalledTimes(1);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("renders the letter plate and heading when letter and plateState are supplied", () => {
    const { tree } = form({ type: "alt_answer_valid", letter: "d", plateState: "wrong" });
    expect(textOf(tree)).toContain("Bu soruda ne yanlış?");
    expect(findOne(tree, (el) => el.props["data-state"] === "wrong")).toBeTruthy();
  });

  it("says so when sending failed", () => {
    const { tree } = form({ type: "bad_clue", failed: true });

    expect(textOf(tree)).toContain(REPORT_FAILED_MESSAGE);
    expect(textOf(form({ type: "bad_clue" }).tree)).not.toContain("Gönderilemedi");
  });

  it("on a 429 it says the seconds to wait instead of the general failure text", () => {
    const { tree } = form({ type: "bad_clue", failed: true, retryAfterSeconds: 17 });

    expect(textOf(tree)).toContain(rateLimitedMessage(17));
    expect(textOf(tree)).not.toContain(REPORT_FAILED_MESSAGE);
  });

  it("every control in the open form meets the 44x44 touch target floor", () => {
    const { tree } = form({ type: "alt_answer_valid" });
    const offenders = findAll(tree, isInteractive, { expand: true }).filter((el) => {
      const classes = classesOf(el);
      return !(classes.includes("min-h-11") && classes.includes("min-w-11"));
    });

    expect(offenders).toEqual([]);
  });
});

describe("postReport — network errors, HTTP status and rate limits", () => {
  const payload = {
    sessionId: 3,
    questionId: 11,
    type: "bad_clue" as const,
    note: "bozuk",
  };

  it("returns ok on a 2xx ack and a failure on non-OK HTTP", async () => {
    const okFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, alreadyReported: false }), { status: 200 }),
    );
    const failFetch = vi.fn(async () => new Response("{}", { status: 500 }));

    await expect(postReport(payload, okFetch as unknown as typeof fetch)).resolves.toEqual({
      ok: true,
    });
    await expect(postReport(payload, failFetch as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 500,
    });
  });

  it("carries the server's Retry-After on a 429, nothing without the header", async () => {
    const limited = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "Too many requests" }), {
          status: 429,
          headers: { "Retry-After": "17" },
        }),
    );
    const bare = vi.fn(async () => new Response("{}", { status: 429 }));

    await expect(postReport(payload, limited as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 17,
    });
    await expect(postReport(payload, bare as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      reason: "http",
      status: 429,
    });
  });

  it("a throwing request (no network) becomes a network failure, not a hung sending", async () => {
    const throwingFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    await expect(postReport(payload, throwingFetch as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      reason: "network",
    });
  });

  it("a 2xx body without the ack is an invalid failure, not a success", async () => {
    const htmlBody = vi.fn(async () => new Response("<html/>", { status: 200 }));

    await expect(postReport(payload, htmlBody as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});
