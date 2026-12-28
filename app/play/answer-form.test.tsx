import { describe, expect, it, vi } from "vitest";

import { ANSWER_MAX_LENGTH } from "../../lib/answer-length";
import { createSingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
} from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

type SetupOptions = {
  /** Mocked server behavior: delayed or failing resolve simulation. */
  resolveImpl?: (answer: string) => Promise<void>;
  /** Also log focus calls into `calls` (default: false). */
  logFocus?: boolean;
  /** Error message shown by the form (default: none). */
  error?: string | null;
};

function setup(
  answerText = "kedi",
  { resolveImpl, logFocus = false, error = null }: SetupOptions = {},
) {
  // Shared log for order-sensitive calls: prime, preventDefault, resolve.
  const calls: string[] = [];
  vi.mocked(primeAudioContext).mockReset();
  vi.mocked(primeAudioContext).mockImplementation(() => {
    calls.push("prime");
  });

  // Production contract: onResolve returns whether the game this answer
  // belongs to is still live; returns true while playing (see play-wiring.ts resolveCurrent).
  const onResolve = vi.fn(async (answer: string) => {
    calls.push(`resolve:${answer}`);
    await resolveImpl?.(answer);
    return true;
  });
  const focus = vi.fn(() => {
    if (logFocus) calls.push("focus");
  });
  const inputRef = { current: { focus } as unknown as HTMLInputElement };

  // Single lock like the parent component; `pending` reflects its live state on
  // each render (same result as setPending in PlayClient).
  const flight = createSingleFlight();
  const render = () =>
    AnswerForm({
      clue: "Miyavlayan evcil hayvan",
      answerText,
      onAnswerChange: vi.fn(),
      onResolve,
      inputRef,
      flight,
      pending: flight.busy,
      error,
    });
  const query = (tree: ReturnType<typeof render>) => ({
    tree,
    form: findOne(tree, byTag("form")),
    input: findOne(tree, byTag("input")),
    gonder: findOne(tree, buttonLabelled("Gönder")),
    pas: findOne(tree, buttonLabelled("Pas")),
  });

  return {
    ...query(render()),
    calls,
    onResolve,
    focus,
    flight,
    /** Re-renders with the same props to inspect the UI during an in-flight request. */
    rerender: () => query(render()),
  };
}

function fakeEvent(key?: string, calls?: string[]) {
  return {
    key,
    preventDefault: vi.fn(() => {
      calls?.push("preventDefault");
    }),
  };
}

describe("AnswerForm — Gönder and Pas buttons", () => {
  it("keeps both buttons inside the form after the input in Gönder -> Pas order", () => {
    const { tree } = setup();

    const order = findAll(tree, (el) => ["input", "button"].includes(String(el.type))).map(
      (el) => (el.type === "input" ? "input" : (el.props.type ?? "button")),
    );

    expect(order).toEqual(["input", "submit", "button"]);
  });

  it("makes Gönder a submit button and Pas a non-submit button", () => {
    const { gonder, pas } = setup();

    expect(gonder.props.type).toBe("submit");
    expect(pas.props.type).toBe("button");
  });

  it("routes Gönder and Enter through the same form onSubmit path", () => {
    const { form, input, onResolve } = setup("kedi");

    // Enter: keydown is not prevented; browser submits the form natively.
    const enter = fakeEvent("Enter");
    handler(input, "onKeyDown")(enter);
    expect(enter.preventDefault).not.toHaveBeenCalled();
    expect(onResolve).not.toHaveBeenCalled();

    // Form submission triggered by either Enter or Gönder resolves the answer.
    const submit = fakeEvent();
    handler(form, "onSubmit")(submit);

    expect(submit.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("kedi");
  });

  it("Enter on an empty box neither passes nor submits", () => {
    const { form, onResolve } = setup("   ");
    handler(form, "onSubmit")(fakeEvent());
    expect(onResolve).not.toHaveBeenCalled();
  });

  it("Pas resolves with an empty answer (server treats empty as pass)", () => {
    const { pas, onResolve } = setup("yarım kalmış yazı");

    handler(pas, "onClick")();

    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("");
  });

  it("preserves the Tab shortcut: prevents default and passes", () => {
    const { input, onResolve } = setup();

    const tab = fakeEvent("Tab");
    handler(input, "onKeyDown")(tab);

    expect(tab.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("");
  });
});

describe("AnswerForm — Pas button and Tab share the same code path", () => {
  function passViaButton(answerText: string) {
    const { pas, calls, onResolve } = setup(answerText);
    handler(pas, "onClick")(fakeEvent());
    return { calls, onResolve };
  }

  function passViaTab(answerText: string) {
    const { input, calls, onResolve } = setup(answerText);
    handler(input, "onKeyDown")(fakeEvent("Tab"));
    return { calls, onResolve };
  }

  it("produces the exact same call sequence: prime first, then resolve with empty answer", () => {
    const button = passViaButton("kedi");
    const tab = passViaTab("kedi");

    expect(button.calls).toEqual(["prime", "resolve:"]);
    expect(tab.calls).toEqual(button.calls);
  });

  it("both ignore any typed text in the box and send an empty answer", () => {
    for (const { onResolve } of [passViaButton("yarım kalmış"), passViaTab("yarım kalmış")]) {
      expect(onResolve).toHaveBeenCalledTimes(1);
      expect(onResolve).toHaveBeenCalledWith("");
    }
  });

  it("non-Tab keys do not pass", () => {
    const { input, onResolve } = setup();

    handler(input, "onKeyDown")(fakeEvent("a"));
    handler(input, "onKeyDown")(fakeEvent("Enter"));

    expect(onResolve).not.toHaveBeenCalled();
  });
});

describe("AnswerForm — buttons call primeAudioContext before anything else", () => {
  it("Pas: primes synchronously before resolve", () => {
    const { pas, calls } = setup();

    handler(pas, "onClick")(fakeEvent("", calls));

    // No await: prime must have run on the synchronous gesture call stack.
    expect(calls).toEqual(["prime", "resolve:"]);
  });

  it("Gönder (form submit): primes even before preventDefault and resolve", () => {
    const { form, calls } = setup("kedi");

    handler(form, "onSubmit")(fakeEvent(undefined, calls));

    expect(calls).toEqual(["prime", "preventDefault", "resolve:kedi"]);
  });

  it("keystrokes in the input also prime (existing behavior preserved)", () => {
    const { input, calls } = setup();

    handler(input, "onKeyDown")(fakeEvent("a", calls));

    expect(calls).toEqual(["prime"]);
  });
});

describe("AnswerForm — tapping a button does not steal focus from the input", () => {
  it("Gönder and Pas: mousedown prevents default so focus stays on the input", () => {
    const { gonder, pas } = setup();

    for (const button of [gonder, pas]) {
      const down = fakeEvent();
      handler(button, "onMouseDown")(down);
      expect(down.preventDefault).toHaveBeenCalledTimes(1);
    }
  });

  it("the input itself does not prevent mousedown (so users can focus and type)", () => {
    const { input } = setup();

    expect(input.props.onMouseDown).toBeUndefined();
  });

  it("Pas: focuses synchronously first, then focuses input again after resolve", async () => {
    let finish!: () => void;
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });

    const done = handler(pas, "onClick")() as Promise<void>;

    // Before server responds: focused inside the gesture, no post-request focus yet.
    expect(calls).toEqual(["prime", "focus", "resolve:"]);

    finish();
    await done;
    expect(calls).toEqual(["prime", "focus", "resolve:", "focus"]);
  });

  it("Gönder: focuses synchronously first, then focuses input again after resolve", async () => {
    let finish!: () => void;
    const { form, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });

    const done = handler(form, "onSubmit")(fakeEvent(undefined, calls)) as Promise<void>;
    expect(calls).toEqual(["prime", "preventDefault", "focus", "resolve:kedi"]);

    finish();
    await done;
    expect(calls).toEqual(["prime", "preventDefault", "focus", "resolve:kedi", "focus"]);
  });

  it("Tab shortcut goes through the same focus guard", async () => {
    const { input, focus } = setup("kedi");

    await handler(input, "onKeyDown")(fakeEvent("Tab"));

    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("returns focus to input even when the action rejects (network drop)", async () => {
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () => Promise.reject(new Error("ağ hatası")),
    });

    await expect(handler(pas, "onClick")() as Promise<void>).rejects.toThrow("ağ hatası");

    expect(calls.at(-1)).toBe("focus");
  });

  it("does NOT return focus if onResolve returns false (game ended or restarted)", async () => {
    // Production flow: a late old answer must not steal focus from the new game
    // opened via "Play again" (see play-wiring.ts resolveCurrent).
    const { pas, calls, onResolve } = setup("kedi", { logFocus: true });
    let finish!: () => void;
    onResolve.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = () => resolve(false);
        }),
    );

    const done = handler(pas, "onClick")() as Promise<void>;

    // Synchronous focus happened; no post-request focus yet.
    expect(calls).toEqual(["prime", "focus"]);

    finish();
    await done;

    // Game ended: no second focus.
    expect(calls).toEqual(["prime", "focus"]);
  });
});

describe("AnswerForm — touch targets at least 44×44", () => {
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);

  it("Gönder, Pas and input carry min-h-11 / min-w-11 (2.75rem = 44px)", () => {
    const { gonder, pas, input } = setup();

    for (const [name, el] of [
      ["Gönder", gonder],
      ["Pas", pas],
      ["answer input", input],
    ] as const) {
      expect(classesOf(el), name).toEqual(expect.arrayContaining(["min-h-11", "min-w-11"]));
    }
  });
});

describe("AnswerForm — narrow screen (~400px) layout", () => {
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);

  it("stacks vertically at full width: input on top, buttons below", () => {
    const { form, tree } = setup();

    expect(classesOf(form)).toEqual(expect.arrayContaining(["flex", "flex-col", "w-full"]));

    // DOM order is input -> buttons; flex-col keeps visual order the same.
    const order = findAll(tree, (el) => ["input", "button"].includes(String(el.type))).map(
      (el) => String(el.type),
    );
    expect(order).toEqual(["input", "button", "button"]);
  });

  it("lays buttons out in one full-width row: wider blue Gönder left, outlined Pas right", () => {
    const { tree, gonder, pas } = setup();
    const row = findOne(
      tree,
      (el) => el.type === "div" && classesOf(el).includes("flex") && classesOf(el).includes("w-full"),
    );

    expect(classesOf(row)).toEqual(expect.arrayContaining(["flex", "w-full"]));
    expect(classesOf(gonder)).toEqual(
      expect.arrayContaining(["flex-[2]", "bg-accent", "text-on-accent"]),
    );
    expect(classesOf(pas)).toEqual(
      expect.arrayContaining(["flex-1", "bg-paper", "text-ink", "border-ink"]),
    );
  });

  it("uses no fixed pixel widths that could overflow 400px", () => {
    const { tree } = setup();

    // 44px touch floor (min-w-11) is the only legitimate fixed width; any
    // numeric/arbitrary width can overflow 400px. Named tokens (max-w-field) are fine.
    const fixedWidths = findAll(tree, () => true)
      .flatMap(classesOf)
      .filter((c) => /^(?:min-|max-)?w-(?:\d+|\[[^\]]+\])$/.test(c))
      .filter((c) => c !== "min-w-11");

    expect(fixedWidths).toEqual([]);
  });
});

describe("AnswerForm — no second submission while a request is in flight", () => {
  /** Manually resolvable server response representing an in-flight request. */
  function inFlight(answerText = "kedi") {
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const ctx = setup(answerText, {
      resolveImpl: () =>
        new Promise<void>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    });
    return { ...ctx, finish: () => finish(), fail: (e: Error) => fail(e) };
  }

  it("tapping Pas twice in a row sends one request (even in the same tick)", async () => {
    const { pas, onResolve, finish } = inFlight();

    const first = handler(pas, "onClick")() as Promise<void>;
    const second = handler(pas, "onClick")() as Promise<void>;

    expect(onResolve).toHaveBeenCalledTimes(1);

    finish();
    await Promise.all([first, second]);
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it("pressing Gönder twice sends one request; ignored submission still prevents default", async () => {
    const { form, onResolve, finish } = inFlight("kedi");

    const firstEvent = fakeEvent();
    const secondEvent = fakeEvent();
    const first = handler(form, "onSubmit")(firstEvent) as Promise<void>;
    const second = handler(form, "onSubmit")(secondEvent) as Promise<void>;

    expect(onResolve).toHaveBeenCalledTimes(1);
    // Even when ignored, default must be prevented so the browser doesn't reload the page.
    expect(secondEvent.preventDefault).toHaveBeenCalledTimes(1);

    finish();
    await Promise.all([first, second]);
  });

  it("Enter key repeat: ignores form submissions while a request is in flight", async () => {
    const { form, input, onResolve, finish } = inFlight("kedi");

    const first = handler(form, "onSubmit")(fakeEvent()) as Promise<void>;

    // Holding Enter repeats keydown; it is not prevented so the browser submits
    // again — the lock catches it.
    const repeat = fakeEvent("Enter");
    handler(input, "onKeyDown")(repeat);
    expect(repeat.preventDefault).not.toHaveBeenCalled();
    await handler(form, "onSubmit")(fakeEvent());

    expect(onResolve).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });

  it("Tab while in flight prevents focus change without sending a second pass", async () => {
    const { input, form, onResolve, finish } = inFlight("kedi");

    const first = handler(form, "onSubmit")(fakeEvent()) as Promise<void>;

    const tab = fakeEvent("Tab");
    await handler(input, "onKeyDown")(tab);

    expect(tab.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("kedi");

    finish();
    await first;
  });

  it("single lock across paths: ignores Gönder while Pas is in flight and vice versa", async () => {
    const passFirst = inFlight("kedi");
    const p = handler(passFirst.pas, "onClick")() as Promise<void>;
    await handler(passFirst.form, "onSubmit")(fakeEvent());
    expect(passFirst.onResolve).toHaveBeenCalledTimes(1);
    expect(passFirst.onResolve).toHaveBeenCalledWith("");
    passFirst.finish();
    await p;

    const submitFirst = inFlight("kedi");
    const s = handler(submitFirst.form, "onSubmit")(fakeEvent()) as Promise<void>;
    await handler(submitFirst.pas, "onClick")();
    expect(submitFirst.onResolve).toHaveBeenCalledTimes(1);
    expect(submitFirst.onResolve).toHaveBeenCalledWith("kedi");
    submitFirst.finish();
    await s;
  });

  it("allows a new submission once the request completes", async () => {
    const { pas, onResolve, finish } = inFlight();

    const first = handler(pas, "onClick")() as Promise<void>;
    finish();
    await first;

    void handler(pas, "onClick")();
    expect(onResolve).toHaveBeenCalledTimes(2);
  });
});

describe("AnswerForm — UI during an in-flight request", () => {
  const ariaDisabled = (el: { props: Record<string, unknown> }) => el.props["aria-disabled"];

  it("sets Gönder and Pas aria-disabled while keeping the input ENABLED (keyboard stays open)", async () => {
    const { pas, rerender, flight } = setup("kedi", { resolveImpl: () => new Promise(() => {}) });

    expect(ariaDisabled(rerender().gonder)).toBe(false);
    expect(ariaDisabled(rerender().pas)).toBe(false);

    void handler(pas, "onClick")();
    expect(flight.busy).toBe(true);

    const during = rerender();
    expect(ariaDisabled(during.gonder)).toBe(true);
    expect(ariaDisabled(during.pas)).toBe(true);
    // Disabling the input closes the keyboard on phones.
    expect(during.input.props.disabled).toBeUndefined();
    expect(during.input.props.readOnly).toBeUndefined();
  });

  it("buttons are not natively disabled so mouse events (focus guard) are not swallowed", () => {
    const { gonder, pas, rerender } = setup("kedi", { resolveImpl: () => new Promise(() => {}) });
    void handler(pas, "onClick")();

    for (const button of [rerender().gonder, rerender().pas]) {
      expect(button.props.disabled).toBeUndefined();
      const down = fakeEvent();
      handler(button, "onMouseDown")(down);
      expect(down.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(gonder.props.type).toBe("submit");
  });

  it("defines disabled styling class (aria-disabled:opacity-40)", () => {
    const { gonder, pas } = setup();

    for (const button of [gonder, pas]) {
      expect(button.props.className).toContain("aria-disabled:opacity-40");
    }
  });

  it("re-enables buttons when the request finishes", async () => {
    const { pas, rerender, finish } = (() => {
      let done!: () => void;
      const ctx = setup("kedi", {
        resolveImpl: () =>
          new Promise<void>((resolve) => {
            done = resolve;
          }),
      });
      return { ...ctx, finish: () => done() };
    })();

    const running = handler(pas, "onClick")() as Promise<void>;
    expect(ariaDisabled(rerender().pas)).toBe(true);

    finish();
    await running;

    expect(ariaDisabled(rerender().pas)).toBe(false);
    expect(ariaDisabled(rerender().gonder)).toBe(false);
  });
});

describe("AnswerForm — controls re-enable after a failed request", () => {
  it("a single failed request does not lock the game: buttons re-enable and retry works", async () => {
    let attempt = 0;
    const { pas, form, rerender, onResolve, flight } = setup("kedi", {
      resolveImpl: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error("ağ koptu");
      },
    });

    // Locked while in flight, open again after error.
    const failing = handler(pas, "onClick")() as Promise<void>;
    expect(rerender().pas.props["aria-disabled"]).toBe(true);
    await expect(failing).rejects.toThrow("ağ koptu");

    expect(flight.busy).toBe(false);
    expect(rerender().pas.props["aria-disabled"]).toBe(false);
    expect(rerender().gonder.props["aria-disabled"]).toBe(false);

    // Retry is possible: both Gönder and Pas paths work.
    await handler(form, "onSubmit")(fakeEvent());
    expect(onResolve).toHaveBeenCalledTimes(2);
    expect(onResolve).toHaveBeenLastCalledWith("kedi");
  });

  it("returns focus to input after error so keyboard stays open", async () => {
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () => Promise.reject(new Error("ağ koptu")),
    });

    await expect(handler(pas, "onClick")() as Promise<void>).rejects.toThrow("ağ koptu");

    expect(calls.at(-1)).toBe("focus");
  });
});

describe("AnswerForm — answer box matches server length cap", () => {
  it("maxLength equals ANSWER_MAX_LENGTH so input prevents answers the server would reject", () => {
    const { input } = setup();

    expect(input.props.maxLength).toBe(ANSWER_MAX_LENGTH);
  });
});

describe("AnswerForm — failed request message", () => {
  const MESSAGE = "Cevap gönderilemedi. Tekrar dene.";
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);
  const alerts = (tree: Parameters<typeof findAll>[0]) =>
    findAll(tree, (el) => el.props.role === "alert");

  it("renders no alert when there is no error", () => {
    const { tree } = setup("kedi", { error: null });

    expect(alerts(tree)).toHaveLength(0);
  });

  it("renders a single role=alert element with the message when error is set", () => {
    const { tree } = setup("kedi", { error: MESSAGE });

    const [alert, ...rest] = alerts(tree);
    expect(rest).toHaveLength(0);
    expect(alert.type).toBe("p");
    expect(textOf(alert.props.children)).toBe(MESSAGE);
    expect(classesOf(alert)).toContain("text-error");
  });

  it("places the message below the buttons inside the form", () => {
    const { tree } = setup("kedi", { error: MESSAGE });

    const order = findAll(
      tree,
      (el) => ["input", "button"].includes(String(el.type)) || el.props.role === "alert",
    ).map((el) => (el.props.role === "alert" ? "alert" : String(el.type)));

    expect(order).toEqual(["input", "button", "button", "alert"]);
  });

  it("message does not lock controls: player can retry the same question", async () => {
    const { pas, gonder, form, onResolve } = setup("kedi", { error: MESSAGE });

    expect(pas.props["aria-disabled"]).toBe(false);
    expect(gonder.props["aria-disabled"]).toBe(false);

    await handler(form, "onSubmit")(fakeEvent());
    expect(onResolve).toHaveBeenCalledWith("kedi");
  });
});

describe("AnswerForm — compact view and visual answer feedback", () => {
  it("in compact keyboard view shows progress text and Pas button with enterKeyHint='send'", () => {
    const tree = AnswerForm({
      clue: "Miyavlayan evcil hayvan",
      answerText: "ke",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      compact: true,
      progressText: "10 / 26",
    });

    const input = findOne(tree, byTag("input"));
    expect(input.props.enterKeyHint).toBe("send");
    expect(textOf(tree)).toContain("10 / 26");
    expect(findAll(tree, buttonLabelled("Pas"))).toHaveLength(1);
    expect(findAll(tree, buttonLabelled("Gönder"))).toEqual([]);
  });

  it("shows visual right and wrong answer feedback without unmounting the input", () => {
    const correctTree = AnswerForm({
      clue: "Kumaş dikmeye yarayan araç",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      feedback: {
        letter: "i",
        clue: "Kumaş dikmeye yarayan araç",
        typedAnswer: "iğne",
        outcome: "correct",
        nextLetter: "k",
      },
    });

    expect(findAll(correctTree, byTag("input"))).toHaveLength(1);
    expect(textOf(correctTree)).toContain("iğne");
    expect(textOf(correctTree)).toContain("Doğru. Sıradaki harf K.");
    expect(findOne(correctTree, (el) => el.props["data-state"] === "correct")).toBeTruthy();

    const wrongTree = AnswerForm({
      clue: "Gemiye yön veren düzenek",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      feedback: {
        letter: "d",
        clue: "Gemiye yön veren düzenek",
        typedAnswer: "direksiyon",
        outcome: "wrong",
        nextLetter: "e",
      },
    });

    expect(findAll(wrongTree, byTag("input"))).toHaveLength(1);
    expect(textOf(wrongTree)).toContain("direksiyon");
    expect(textOf(wrongTree)).toContain("Yanlış. Doğrusunu oyunun sonunda görürsün.");
    expect(findOne(wrongTree, (el) => el.props["data-state"] === "wrong")).toBeTruthy();
  });

  it("keeps a persistent role='status' live region mounted when idle and updates its text on feedback", () => {
    const idleTree = setup("kedi").tree;
    const idleStatus = findOne(idleTree, (el) => el.props.role === "status");
    expect(textOf(idleStatus)).toBe("");

    const feedbackTree = AnswerForm({
      clue: "Kumaş dikmeye yarayan araç",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      feedback: {
        letter: "i",
        clue: "Kumaş dikmeye yarayan araç",
        typedAnswer: "iğne",
        outcome: "correct",
        nextLetter: "k",
      },
    });
    const activeStatus = findOne(feedbackTree, (el) => el.props.role === "status");
    expect(textOf(activeStatus)).toBe("iğne. Doğru. Sıradaki harf K.");
  });

  it("blocks submit, pass, Enter, and Tab while answer feedback is shown (Tab still prevents default)", async () => {
    const onResolve = vi.fn(async () => true);
    const tree = AnswerForm({
      clue: "Gemiye yön veren düzenek",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve,
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      feedback: {
        letter: "d",
        clue: "Gemiye yön veren düzenek",
        typedAnswer: "direksiyon",
        outcome: "wrong",
        nextLetter: "e",
      },
    });

    const form = findOne(tree, byTag("form"));
    const input = findOne(tree, byTag("input"));
    const pas = findOne(tree, buttonLabelled("Pas"));

    // 1. Submit button / form submission
    const submitEvent = fakeEvent();
    await handler(form, "onSubmit")(submitEvent);
    expect(submitEvent.preventDefault).toHaveBeenCalledTimes(1);

    // 2. Pass button click
    await handler(pas, "onClick")(fakeEvent());

    // 3. Enter keydown
    const enterEvent = fakeEvent("Enter");
    handler(input, "onKeyDown")(enterEvent);
    expect(enterEvent.preventDefault).toHaveBeenCalledTimes(1);

    // 4. Tab keydown: keeps focus in place via preventDefault without passing
    const tabEvent = fakeEvent("Tab");
    handler(input, "onKeyDown")(tabEvent);
    expect(tabEvent.preventDefault).toHaveBeenCalledTimes(1);

    expect(onResolve).not.toHaveBeenCalled();
  });
});
