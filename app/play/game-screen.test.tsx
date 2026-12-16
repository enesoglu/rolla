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
import { GameScreen } from "./game-screen";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

/**
 * "Every interactive element on screen must meet the 44×44 floor." Defined
 * broadly on purpose: anything clickable regardless of tag is checked (e.g., a
 * <div onClick> or role="button"), so a fake button cannot slip past the audit.
 */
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

/** Readable dump of interactive elements below the floor; empty = clean. */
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
    /** Finish game failed: whether manual retry is in flight. */
    finishFailure?: { busy: boolean } | null;
  } = {},
) {
  const { withForm = true, ring = buildRing(), error = null, finishFailure = null } = overrides;
  const onToggleMuted = vi.fn();
  const onSelectLetter = vi.fn();
  const onRetry = vi.fn();

  const tree = GameScreen({
    minutes: "05",
    seconds: "07",
    muted: false,
    onToggleMuted,
    ring,
    onSelectLetter,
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

  return { tree, onToggleMuted, onSelectLetter, onRetry };
}

describe("GameScreen — every interactive element meets the 44×44 floor", () => {
  it("with answer form open: ring + mute + answer input + Gönder + Pas", () => {
    const { tree } = render();

    const interactive = interactiveIn(tree);
    // Proof that traversal reaches every child component (otherwise the test passes vacuously):
    // 26 letters + mute + Gönder + Pas = 29 buttons, 1 answer input.
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(29);
    expect(interactive.filter((el) => el.type === "input").length).toBeGreaterThanOrEqual(1);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("when no letters remain (no form): ring + mute", () => {
    const { tree } = render({ withForm: false });

    const interactive = interactiveIn(tree);
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(27);
    expect(interactive.some((el) => el.type === "input")).toBe(false);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("passes the audit while an error message is shown (message is not interactive)", () => {
    const { tree } = render({ error: "Cevap gönderilemedi. Tekrar dene." });

    const alerts = findAll(tree, (el) => el.props.role === "alert", { expand: true });
    expect(alerts).toHaveLength(1);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("mute button meets the floor (was 62×20, the only small target on screen)", () => {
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

  it("reports if a button without the floor is added to the real screen", () => {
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

describe("GameScreen — behavior preserved during migration", () => {
  // Conditional slots can be `null`/`false`; order only includes rendered children.
  const renderedOrder = (tree: { props: { children: unknown } }) =>
    (tree.props.children as (TreeElement | null | false)[])
      .filter((child): child is TreeElement => Boolean(child))
      .map((child) => (typeof child.type === "function" ? child.type.name : String(child.type)));

  it("component order: header, score, ring, answer form", () => {
    const { tree } = render();

    expect(renderedOrder(tree)).toEqual(["div", "ScoreLine", "LetterRing", "AnswerForm"]);
  });

  it("places finish failure block last, after the form", () => {
    const { tree } = render({ finishFailure: { busy: false } });

    expect(renderedOrder(tree)).toEqual(["div", "ScoreLine", "LetterRing", "AnswerForm", "div"]);
  });

  it("displays time as mm:ss", () => {
    const { tree } = render();

    const timer = findOne(tree, (el) => el.type === "div" && classesOf(el).includes("text-2xl"));
    expect(textOf(timer.props.children)).toBe("05:07");
  });

  it("feeds score line from ring state and renders clue inside the ring", () => {
    const { tree } = render();

    const paragraphs = findAll(tree, (el) => el.type === "p", { expand: true }).map((p) =>
      textOf(p.props.children),
    );
    expect(paragraphs).toContain("1 doğru 1 yanlış 1 pas");
    expect(paragraphs).toContain("Miyavlayan evcil hayvan");
  });

  it("shows 'Sıradaki harf yok.' when there is no form", () => {
    const { tree } = render({ withForm: false });

    const paragraphs = findAll(tree, (el) => el.type === "p", { expand: true }).map((p) =>
      textOf(p.props.children),
    );
    expect(paragraphs).toContain("Sıradaki harf yok.");
    expect(findAll(tree, (el) => el.type === "form", { expand: true })).toHaveLength(0);
  });

  it("wires mute and letter buttons to parent handlers", () => {
    const { tree, onToggleMuted, onSelectLetter } = render();

    handler(findAll(tree, buttonLabelled("Sesi kapat"), { expand: true })[0], "onClick")();
    expect(onToggleMuted).toHaveBeenCalledTimes(1);

    handler(findAll(tree, buttonLabelled("B"), { expand: true })[0], "onClick")();
    expect(onSelectLetter).toHaveBeenCalledWith("b");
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

  it("wires Tekrar dene to parent onRetry as a non-submit button", () => {
    const { tree, onRetry } = render({ finishFailure: { busy: false } });
    const [button] = retryButton(tree);

    handler(button, "onClick")();

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(button.props.type).toBe("button");
  });

  it("sets aria-disabled while retry is in flight; not native disabled", () => {
    const idle = retryButton(render({ finishFailure: { busy: false } }).tree)[0];
    const busy = retryButton(render({ finishFailure: { busy: true } }).tree)[0];

    expect(idle.props["aria-disabled"]).toBe(false);
    expect(busy.props["aria-disabled"]).toBe(true);
    expect(busy.props.disabled).toBeUndefined();
    expect(String(busy.props.className)).toContain("aria-disabled:opacity-40");
  });

  it("shows message and button even when no letters remain (no form)", () => {
    const { tree } = render({ withForm: false, finishFailure: { busy: false } });

    expect(alerts(tree)).toHaveLength(1);
    expect(retryButton(tree)).toHaveLength(1);
  });

  it("Tekrar dene button also meets the 44×44 floor: passes screen audit", () => {
    for (const withForm of [true, false]) {
      const { tree } = render({ withForm, finishFailure: { busy: false } });

      expect(belowTouchFloor(tree), `withForm=${withForm}`).toEqual([]);
      const [button] = retryButton(tree);
      expect(meetsFloor(button)).toBe(true);
    }
  });
});

describe("GameScreen — clue and keyboard view", () => {
  const screen = (compact?: boolean) =>
    GameScreen({
      minutes: "05",
      seconds: "07",
      muted: false,
      onToggleMuted: vi.fn(),
      ring: buildRing(),
      onSelectLetter: vi.fn(),
      compact,
      answerForm: {
        clue: "Miyavlayan evcil hayvan",
        answerText: "",
        onAnswerChange: vi.fn(),
        onResolve: vi.fn(async () => true),
        inputRef: { current: null },
        flight: createSingleFlight(),
        pending: false,
        error: null,
      },
      finishFailure: null,
    });

  it("links the answer box to the clue for screen readers", () => {
    const tree = screen();
    const input = findAll(tree, (el) => el.type === "input", { expand: true })[0];
    const clue = findAll(tree, (el) => el.props.id === input.props["aria-describedby"], { expand: true });

    expect(clue).toHaveLength(1);
    expect(clue[0].props.children).toBe("Miyavlayan evcil hayvan");
  });

  it("sets data-compact only when the keyboard is open", () => {
    expect(screen(true).props["data-compact"]).toBe(true);
    expect(screen(false).props["data-compact"]).toBeUndefined();
  });
});
