import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { findAll, findOne, textOf } from "../../tests/support/element-tree";
import {
  EmptyPlate,
  Plate,
  ringStatusToPlateState,
  StaticPlate,
  type PlateState,
} from "./plate";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("Plate — six states, non-color marks and Turkish screen-reader labels", () => {
  const ALL_STATES: PlateState[] = [
    "idle",
    "current",
    "correct",
    "wrong",
    "passed",
    "active-passed",
    "not-in-game",
  ];

  it("carries its state class and cannot be pressed or focused in any state", () => {
    for (const state of ALL_STATES) {
      const plate = Plate({ letter: "a", state });
      const look = state === "active-passed" ? "current" : state;
      expect(classesOf(plate), state).toEqual(expect.arrayContaining(["plate", `plate--${look}`]));
      expect(plate.type).toBe("span");
      expect(plate.props.role).toBe("img");
      expect(plate.props).not.toHaveProperty("onClick");
      expect(plate.props).not.toHaveProperty("tabIndex");
    }
  });

  it("makes a letter that comes round again look current and keeps its passed mark", () => {
    const again = Plate({ letter: "c", state: "active-passed" });
    expect(classesOf(again)).toContain("plate--current");
    expect(classesOf(again)).not.toContain("plate--passed");
    expect(findOne(again, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "hollow-dot",
    );
  });

  it("has a distinct non-color mark for every state", () => {
    const markOf = (state: PlateState) => {
      const button = Plate({ letter: "ğ", state });
      const marks = findAll(button, (el) => el.props["data-mark"] !== undefined);
      expect(marks, state).toHaveLength(1);
      return { button, mark: marks[0] };
    };

    expect(markOf("correct").mark.props["data-mark"]).toBe("tick");
    expect(markOf("passed").mark.props["data-mark"]).toBe("hollow-dot");
    expect(markOf("active-passed").mark.props["data-mark"]).toBe("hollow-dot");
    expect(markOf("current").mark.props["data-mark"]).toBe("current");

    // In wrong state, two short corner diagonal segments keep the center letter completely clear.
    const wrong = markOf("wrong");
    expect(wrong.mark.props["data-mark"]).toBe("diagonal");
    const lines = findAll(wrong.mark, (el) => el.type === "line");
    expect(lines).toHaveLength(2);
    expect(Number(lines[0].props.x2)).toBeLessThanOrEqual(7);
    expect(Number(lines[0].props.y2)).toBeGreaterThanOrEqual(17);
    expect(Number(lines[1].props.x1)).toBeGreaterThanOrEqual(17);
    expect(Number(lines[1].props.y1)).toBeLessThanOrEqual(7);
    const letterSpan = findOne(wrong.button, (el) => classesOf(el).includes("plate-letter"));
    expect(classesOf(letterSpan)).toContain("z-10");

    // Not-in-game plate is muted.
    const unused = Plate({ letter: "ğ", state: "not-in-game" });
    expect(classesOf(unused)).toContain("plate--not-in-game");
  });

  it("exposes letter and state in Turkish for screen readers; visible text is Turkish uppercase", () => {
    const cases: [string, PlateState, string, string][] = [
      ["i", "idle", "İ", "İ, bekliyor"],
      ["ç", "current", "Ç", "Ç, şu anki harf"],
      ["a", "correct", "A", "A, doğru"],
      ["b", "wrong", "B", "B, yanlış"],
      ["c", "passed", "C", "C, pas geçildi"],
      ["c", "active-passed", "C", "C, şu anki harf"],
      ["ş", "not-in-game", "Ş", "Ş, oyunda değil"],
    ];

    for (const [letter, state, visible, label] of cases) {
      const button = Plate({ letter, state });
      expect(textOf(button)).toBe(visible);
      expect(button.props["aria-label"]).toBe(label);
      expect(button.props["aria-current"]).toBe(state === "current" || state === "active-passed");
    }
  });

  it("ringStatusToPlateState maps all states including active-passed", () => {
    expect(ringStatusToPlateState("idle")).toBe("idle");
    expect(ringStatusToPlateState("active")).toBe("current");
    expect(ringStatusToPlateState("active-passed")).toBe("active-passed");
    expect(ringStatusToPlateState("correct")).toBe("correct");
    expect(ringStatusToPlateState("wrong")).toBe("wrong");
    expect(ringStatusToPlateState("passed")).toBe("passed");
    expect(ringStatusToPlateState(undefined)).toBe("not-in-game");
  });

  it("EmptyPlate is decorative: carries aria-hidden and is not interactive", () => {
    const empty = EmptyPlate({});
    expect(empty.type).toBe("div");
    expect(empty.props["aria-hidden"]).toBe("true");
    expect(empty.props.onClick).toBeUndefined();
    expect(textOf(empty)).toBe("");
  });
});

describe("StaticPlate", () => {
  it("uses Turkish uppercase and draws state marks (tick, diagonal, hollow-dot)", () => {
    const correct = StaticPlate({ letter: "i", state: "correct", srOutcome: "doğru" });
    const wrong = StaticPlate({ letter: "ş", state: "wrong", srOutcome: "yanlış" });
    const passed = StaticPlate({ letter: "ğ", state: "passed", srOutcome: "pas geçildi" });
    const idle = StaticPlate({ letter: "ı", state: "idle", srOutcome: "cevapsız" });

    expect(textOf(correct)).toBe("İ, doğru");
    expect(findOne(correct, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "tick",
    );
    expect(correct.props["aria-hidden"]).toBeUndefined();

    expect(textOf(wrong)).toBe("Ş, yanlış");
    expect(findOne(wrong, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "diagonal",
    );

    expect(textOf(passed)).toBe("Ğ, pas geçildi");
    expect(findOne(passed, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "hollow-dot",
    );

    expect(textOf(idle)).toBe("I, cevapsız");
    expect(findAll(idle, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
  });

  it("hides the plate from screen readers and is not a button when srOutcome is omitted", () => {
    const decorative = StaticPlate({ letter: "r", state: "current" });

    expect(decorative.type).toBe("span");
    expect(decorative.props["aria-hidden"]).toBe("true");
    expect(decorative.props.onClick).toBeUndefined();
    expect(findOne(decorative, (el) => el.props["data-mark"] === "current")).toBeTruthy();
  });
});

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("globals.css — enesoglu brand tokens, 4.5:1 contrast and flat design rules", () => {
  const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf-8");

  const block = (from: number) => css.slice(css.indexOf("{", from) + 1, css.indexOf("}", from));
  const declared = (text: string) =>
    Object.fromEntries(
      [...text.matchAll(/--(?:color|app)-([\w-]+):\s*([^;]+);/g)].map((m) => [
        m[1],
        m[2].trim().replace(/\/\*.*?\*\//g, "").trim(),
      ]),
    );

  const themeTokens = declared(block(css.indexOf("@theme {")));
  const rootTokens = declared(block(css.indexOf(":root {")));
  const rollaLight = declared(block(css.indexOf("[data-app='rolla'] {")));
  const darkTokens = declared(block(css.indexOf("[data-theme='dark'] {")));
  const rollaDark = declared(block(css.indexOf("[data-theme='dark'] [data-app='rolla']")));

  const light = { ...themeTokens, ...rootTokens, ...rollaLight };
  const dark = { ...light, ...darkTokens, ...rollaDark };

  const resolve = (theme: Record<string, string>, name: string): string => {
    const value = theme[name];
    const ref = value?.match(/^var\(--(?:color|app)-([\w-]+)\)$/);
    return ref ? resolve(theme, ref[1]) : value;
  };

  it("does not use scroll-snap on the keyboard-open strip, gradients, or box-shadows", () => {
    expect(css).not.toMatch(/scroll-snap-(type|align)\s*:/);
    expect(css).not.toMatch(/gradient\s*\(/i);
    expect(css).not.toMatch(/box-shadow\s*:/i);
  });

  it("defines enesoglu brand tokens, dark theme, Onest font, compact strip and reduced motion", () => {
    for (const token of [
      "'Onest Variable'",
      "--color-ink: #0e0e0e",
      "--color-paper: #ffffff",
      "--color-quiet: #6b6b6b",
      "--color-line: #d9d9d9",
      "--color-edge: #8c8c8c",
      "--color-error: #c4122a",
      "--color-rolla: #1747ff",
      "--color-rolla-partner: #ffc71f",
      "--color-plate-green: #17714a",
      "--color-plate-red: #bf2430",
      "[data-theme='dark']",
      "--color-paper: #0e0e0e",
      "--color-quiet: #a3a3a3",
      "--color-error: #ff6b78",
      "--app-accent-text: #5478ff",
      "prefers-color-scheme: dark",
      "prefers-reduced-motion: reduce",
      ".game-screen[data-compact]",
      ".plate--current::after",
    ]) {
      expect(css).toContain(token);
    }
  });

  it("maintains at least 4.5:1 contrast for all text/plate pairs and 3:1 for edges in both themes", () => {
    const pageText = ["ink", "quiet", "error", "accent-text", "success", "danger", "warning"];
    const pairs: [string, string][] = [
      ["on-accent", "accent"],
      ["enamel", "plate-green"],
      ["enamel", "plate-red"],
      ...pageText.map((fg): [string, string] => [fg, "paper"]),
    ];

    for (const [themeName, theme] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      for (const [fg, bg] of pairs) {
        const ratio = contrastRatio(resolve(theme, fg), resolve(theme, bg));
        expect(ratio, `${themeName} theme: ${fg} / ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio("#0e0e0e", resolve(theme, "plate-yellow"))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(resolve(theme, "edge"), resolve(theme, "paper"))).toBeGreaterThanOrEqual(
        3,
      );
    }
  });
});
