import { describe, expect, it, vi } from "vitest";

import { createRing, markOutcome, selectLetter, type RingState } from "../../lib/ring";
import { createSingleFlight } from "../../lib/single-flight";
import {
  buttonLabelled,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import type { AnswerFeedback } from "./answer-form";
import { GameScreen } from "./game-screen";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

const INTERACTIVE_TAGS = new Set(["button", "input", "textarea", "select", "a", "summary"]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "textbox",
  "combobox",
  "slider",
]);

function isInteractive(el: TreeElement): boolean {
  if (el.props.type === "hidden") return false;
  return (
    INTERACTIVE_TAGS.has(String(el.type)) ||
    INTERACTIVE_ROLES.has(String(el.props.role)) ||
    typeof el.props.onClick === "function" ||
    el.props.tabIndex !== undefined
  );
}

const meetsFloor = (el: TreeElement) => {
  const classes = classesOf(el);
  return classes.includes("min-h-11") && classes.includes("min-w-11");
};

function belowTouchFloor(tree: Parameters<typeof findAll>[0]): string[] {
  return findAll(tree, isInteractive, { expand: true })
    .filter((el) => !meetsFloor(el))
    .map((el) => `<${String(el.type)}> ${JSON.stringify(textOf(el.props.children).trim())}`);
}

const interactiveIn = (tree: Parameters<typeof findAll>[0]) =>
  findAll(tree, isInteractive, { expand: true });

function buildRing(): RingState {
  let ring = createRing(["a", "b", "c", "ç", "d"]);
  ring = markOutcome(ring, "a", "correct");
  ring = markOutcome(ring, "b", "wrong");
  ring = markOutcome(ring, "c", "passed");
  return selectLetter(ring, "ç");
}

const FINISH_MESSAGE = "Oyun bitirilemedi.";

function render(
  overrides: {
    withForm?: boolean;
    ring?: RingState;
    error?: string | null;
    compact?: boolean;
    isLastSeconds?: boolean;
    answerFeedback?: AnswerFeedback | null;
    finishConfirmOpen?: boolean;
    finishFailure?: { busy: boolean } | null;
  } = {},
) {
  const {
    withForm = true,
    ring = buildRing(),
    error = null,
    compact = false,
    isLastSeconds = false,
    answerFeedback = null,
    finishConfirmOpen = false,
    finishFailure = null,
  } = overrides;
  const onToggleMuted = vi.fn();
  const onSelectLetter = vi.fn();
  const onRetry = vi.fn();
  const onRequestFinish = vi.fn();
  const onStay = vi.fn();
  const onConfirm = vi.fn();

  const tree = GameScreen({
    minutes: isLastSeconds ? "0" : "3",
    seconds: isLastSeconds ? "09" : "42",
    remainingRatio: isLastSeconds ? 0.03 : 0.74,
    isLastSeconds,
    muted: false,
    onToggleMuted,
    ring,
    onSelectLetter,
    compact,
    answerFeedback,
    onRequestFinish,
    finishConfirm: {
      open: finishConfirmOpen,
      unseenCount: 16,
      onStay,
      onConfirm,
    },
    answerForm: withForm
      ? {
          clue: "Miyavlayan evcil hayvan",
          answerText: "",
          onAnswerChange: vi.fn(),
          onResolve: vi.fn(async () => true),
          inputRef: { current: null },
          flight: createSingleFlight(),
          pending: false,
          error,
        }
      : null,
    finishFailure: finishFailure
      ? { message: FINISH_MESSAGE, busy: finishFailure.busy, onRetry }
      : null,
  });

  return { tree, onToggleMuted, onSelectLetter, onRetry, onRequestFinish, onStay, onConfirm };
}

describe("GameScreen — every interactive element meets the 44×44 floor", () => {
  it("with answer form open: header + ring + mute + finish + answer input + Gönder + Pas", () => {
    const { tree } = render();

    const interactive = interactiveIn(tree);
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(30);
    expect(interactive.filter((el) => el.type === "input").length).toBeGreaterThanOrEqual(1);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("when no letters remain (no form): ring + mute + finish", () => {
    const { tree } = render({ withForm: false });

    const interactive = interactiveIn(tree);
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(28);
    expect(interactive.some((el) => el.type === "input")).toBe(false);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("passes the audit while an error message or confirmation dialog is open", () => {
    const withError = render({ error: "Cevap gönderilemedi. Tekrar dene." }).tree;
    expect(findAll(withError, (el) => el.props.role === "alert", { expand: true })).toHaveLength(1);
    expect(belowTouchFloor(withError)).toEqual([]);

    const withDialog = render({ finishConfirmOpen: true }).tree;
    expect(findAll(withDialog, (el) => el.props.role === "dialog", { expand: true })).toHaveLength(1);
    expect(belowTouchFloor(withDialog)).toEqual([]);
  });

  it("mute button meets the floor", () => {
    const { tree } = render();
    const [mute, ...rest] = findAll(tree, buttonLabelled("Sesi kapat"), { expand: true });

    expect(rest).toHaveLength(0);
    expect(meetsFloor(mute)).toBe(true);
  });
});

describe("GameScreen — audit self-check", () => {
  it("catches every kind of interactive element below the floor", () => {
    const offenders = [
      <main key="a"><button>küçük</button></main>,
      <main key="b"><div onClick={() => {}}>tıkla</div></main>,
      <main key="c"><a href="#">bağlantı</a></main>,
      <main key="d"><input /></main>,
      <main key="e"><div role="button">sahte</div></main>,
      <main key="f"><button className="min-h-11">yalnız yükseklik</button></main>,
      <main key="g"><button className="min-w-11">yalnız genişlik</button></main>,
    ];

    offenders.forEach((tree, i) => {
      expect(belowTouchFloor(tree), `sample ${i}`).toHaveLength(1);
    });
  });

  it("ignores elements that meet the floor and non-interactive elements", () => {
    const clean = (
      <main>
        <button className="min-h-11 min-w-11">tamam</button>
        <p>metin</p>
        <div role="list">liste</div>
        <input type="hidden" />
      </main>
    );

    expect(belowTouchFloor(clean)).toEqual([]);
  });

  it("reports if a button without the floor is added to the real rendered GameScreen", () => {
    const { tree } = render();
    const withBareButton = (
      <div>
        {tree}
        <button>eklenen buton</button>
      </div>
    );

    expect(belowTouchFloor(withBareButton)).toEqual(['<button> "eklenen buton"']);
  });
});

describe("GameScreen — timer, last seconds, score, ring, finish early and feedback", () => {
  it("displays timer as m:ss, switches bar colour and announces last seconds for screen readers on phone", () => {
    const normal = render().tree;
    const normalTimer = findOne(normal, (el) => el.props["data-timer"] === "desktop");
    expect(textOf(normalTimer)).toBe("3:42");
    expect(textOf(normal)).toContain("Kalan süre");
    const normalStatus = findOne(normal, (el) => el.props.role === "status");
    expect(textOf(normalStatus)).toBe("");
    const normalBars = findAll(normal, (el) => el.props["data-timer-bar"] === "true");
    expect(normalBars.every((b) => classesOf(b).includes("bg-ink"))).toBe(true);

    const urgent = render({ isLastSeconds: true }).tree;
    const urgentTimer = findOne(urgent, (el) => el.props["data-timer"] === "desktop");
    expect(textOf(urgentTimer)).toBe("0:09");
    expect(textOf(urgent)).toContain("Son saniyeler");
    const urgentStatus = findOne(urgent, (el) => el.props.role === "status");
    expect(textOf(urgentStatus)).toBe("Son saniyeler");
    const urgentBars = findAll(urgent, (el) => el.props["data-timer-bar"] === "true");
    expect(urgentBars.every((b) => classesOf(b).includes("bg-rolla-partner"))).toBe(true);
  });

  it("feeds score plates from ring state and renders active letter heading and clue inside the ring", () => {
    const { tree } = render();
    const text = textOf(findAll(tree, () => true, { expand: true }).map((el) => textOf(el)));

    expect(text).toContain("1 doğru");
    expect(text).toContain("1 yanlış");
    expect(text).toContain("1 pas");
    expect(text).toContain("Ç harfi");
    expect(text).toContain("Miyavlayan evcil hayvan");
  });

  it("shows 'Sıradaki harf yok.' when there is no form", () => {
    const { tree } = render({ withForm: false });

    const paragraphs = findAll(tree, (el) => el.type === "p", { expand: true }).map((p) =>
      textOf(p.props.children),
    );
    expect(paragraphs).toContain("Sıradaki harf yok.");
    expect(findAll(tree, (el) => el.type === "form", { expand: true })).toHaveLength(0);
  });

  it("wires mute, finish-early trigger, confirmation dialog and letter buttons", () => {
    const { tree, onToggleMuted, onSelectLetter, onRequestFinish } = render();

    handler(findAll(tree, buttonLabelled("Sesi kapat"), { expand: true })[0], "onClick")();
    expect(onToggleMuted).toHaveBeenCalledTimes(1);

    handler(findAll(tree, buttonLabelled("Oyunu bitir"), { expand: true })[0], "onClick")();
    expect(onRequestFinish).toHaveBeenCalledTimes(1);

    handler(findAll(tree, buttonLabelled("B"), { expand: true })[0], "onClick")();
    expect(onSelectLetter).toHaveBeenCalledWith("b");

    const dialog = render({ finishConfirmOpen: true });
    expect(findAll(dialog.tree, (el) => el.props.inert === true)).toHaveLength(1);
    const dialogEl = findOne(dialog.tree, (el) => el.props.role === "dialog");
    expect(dialogEl.props["aria-modal"]).toBe("true");
    expect(textOf(dialog.tree)).toContain("Oyunu bitirelim mi?");
    expect(textOf(dialog.tree)).toContain(
      "16 harfe daha bakmadın. Bitirirsen boş kalan harfler cevapsız sayılır.",
    );
    handler(findAll(dialog.tree, buttonLabelled("Oynamaya dön"), { expand: true })[0], "onClick")();
    expect(dialog.onStay).toHaveBeenCalledTimes(1);
    handler(findAll(dialog.tree, buttonLabelled("Bitir"), { expand: true })[0], "onClick")();
    expect(dialog.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows visual answer feedback during right/wrong moments", () => {
    const { tree } = render({
      answerFeedback: {
        letter: "i",
        clue: "Kumaş dikmeye yarayan araç",
        typedAnswer: "iğne",
        outcome: "correct",
        nextLetter: "k",
      },
    });
    const expandedText = textOf(findAll(tree, () => true, { expand: true }).map(textOf));
    expect(expandedText).toContain("İ harfi");
    expect(expandedText).toContain("iğne");
    expect(expandedText).toContain("Doğru. Sıradaki harf K.");
  });
});

describe("GameScreen — when finishing the game fails", () => {
  const alerts = (tree: Parameters<typeof findAll>[0]) =>
    findAll(tree, (el) => el.props.role === "alert", { expand: true });
  const retryButton = (tree: Parameters<typeof findAll>[0]) =>
    findAll(tree, buttonLabelled("Tekrar dene"), { expand: true });

  it("renders neither message nor Tekrar dene button when there is no error", () => {
    const { tree } = render({ finishFailure: null });

    expect(alerts(tree)).toHaveLength(0);
    expect(retryButton(tree)).toHaveLength(0);
  });

  it("shows message (role=alert) and a single Tekrar dene button on failure", () => {
    const { tree } = render({ finishFailure: { busy: false } });

    const [alert, ...restAlerts] = alerts(tree);
    expect(restAlerts).toHaveLength(0);
    expect(textOf(alert.props.children)).toBe(FINISH_MESSAGE);
    expect(retryButton(tree)).toHaveLength(1);
  });

  it("wires Tekrar dene to parent onRetry as a non-submit button with aria-disabled while busy", () => {
    const { tree, onRetry } = render({ finishFailure: { busy: false } });
    const [button] = retryButton(tree);
    handler(button, "onClick")();
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(button.props.type).toBe("button");

    const busy = retryButton(render({ finishFailure: { busy: true } }).tree)[0];
    expect(busy.props["aria-disabled"]).toBe(true);
    expect(busy.props.disabled).toBeUndefined();
    expect(String(busy.props.className)).toContain("aria-disabled:opacity-40");
  });

  it("Tekrar dene button meets the 44×44 floor in both form states", () => {
    for (const withForm of [true, false]) {
      const { tree } = render({ withForm, finishFailure: { busy: false } });
      expect(belowTouchFloor(tree), `withForm=${withForm}`).toEqual([]);
      expect(meetsFloor(retryButton(tree)[0])).toBe(true);
    }
  });
});

describe("GameScreen — clue and keyboard compact view", () => {
  it("links the answer box to the clue for screen readers", () => {
    const { tree } = render();
    const input = findAll(tree, (el) => el.type === "input", { expand: true })[0];
    const clue = findAll(tree, (el) => el.props.id === input.props["aria-describedby"], {
      expand: true,
    });

    expect(clue).toHaveLength(1);
    expect(clue[0].props.children).toBe("Miyavlayan evcil hayvan");
  });

  it("sets data-compact and hides header & bottom bar when keyboard is open", () => {
    const compactTree = render({ compact: true }).tree;
    expect(compactTree.props["data-compact"]).toBe(true);
    expect(findAll(compactTree, (el) => el.type === "header", { expand: true })).toEqual([]);
    expect(findAll(compactTree, buttonLabelled("Oyunu bitir"), { expand: true })).toEqual([]);
    expect(belowTouchFloor(compactTree)).toEqual([]);

    const normalTree = render({ compact: false }).tree;
    expect(normalTree.props["data-compact"]).toBeUndefined();
  });
});
