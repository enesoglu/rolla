import { describe, expect, it, vi } from "vitest";

import { TURKISH_ALPHABET } from "../../lib/alphabet";
import { createRing, markOutcome, selectLetter, type RingState } from "../../lib/ring";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
} from "../../tests/support/element-tree";
import { LetterRing } from "./letter-ring";

/**
 * Only 7 letters are in play; each state has an example, and the rest of the
 * alphabet is rendered disabled because it is not in the ring.
 */
function buildRing(): RingState {
  let ring = createRing(["a", "b", "c", "ç", "d", "e", "i"]);
  ring = markOutcome(ring, "a", "correct");
  ring = markOutcome(ring, "b", "wrong");
  ring = markOutcome(ring, "c", "passed");
  ring = selectLetter(ring, "ç");
  return ring; // d, e, i: idle
}

function render(onSelectLetter = vi.fn()) {
  const tree = LetterRing({ ring: buildRing(), onSelectLetter });
  return { tree, onSelectLetter, buttons: findAll(tree, byTag("button")) };
}

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("LetterRing — touch targets", () => {
  it("renders a button for each of the 26 letters in alphabetical order", () => {
    const { buttons } = render();

    expect(buttons).toHaveLength(26);
    expect(buttons.map((b) => textOf(b.props.children))).toEqual(
      TURKISH_ALPHABET.map((l) => l.toLocaleUpperCase("tr-TR")),
    );
  });

  it("meets at least 44×44 on every button in every state (min-h-11 / min-w-11 = 2.75rem)", () => {
    const { buttons } = render();

    // Both playable (idle/active/correct/wrong/passed) and disabled letters.
    expect(buttons.some((b) => b.props.disabled === true)).toBe(true);
    expect(buttons.some((b) => b.props.disabled === false)).toBe(true);

    for (const button of buttons) {
      expect(classesOf(button), textOf(button.props.children)).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("places plates on the 8 × 7 CSS grid perimeter and a 12-word clue in the center", () => {
    const longClue =
      "Bir iki üç dört beş altı yedi sekiz dokuz on onbir oniki";
    const tree = LetterRing({
      ring: buildRing(),
      onSelectLetter: vi.fn(),
      clue: longClue,
    });

    expect(classesOf(tree)).toContain("plate-loop");
    const list = findOne(tree, (el) => el.props.role === "group");
    expect(list.props["aria-label"]).toBe("Harf halkası");

    const clueBox = findOne(tree, (el) => classesOf(el).includes("plate-loop-clue"));
    expect(textOf(clueBox)).toContain("Ç harfi");
    const clueText = findOne(clueBox, (el) => el.props.id === "ipucu");
    expect(textOf(clueText)).toBe(longClue);
  });

  it("renders 25 letter buttons and one empty plate in the last slot for a 25-letter alphabet", () => {
    const alphabet25 = TURKISH_ALPHABET.slice(0, 25);
    const tree = LetterRing({
      ring: buildRing(),
      onSelectLetter: vi.fn(),
      alphabet: alphabet25,
    });

    expect(findAll(tree, byTag("button"))).toHaveLength(25);
    const empties = findAll(tree, (el) => el.props["data-state"] === "empty");
    expect(empties).toHaveLength(1);
    expect(empties[0].props.style).toMatchObject({ "--loop-row": 2, "--loop-col": 1 });
  });
});

describe("LetterRing — behavior preserved during migration", () => {
  it("forwards clicked letter to onSelectLetter", () => {
    const { tree, onSelectLetter } = render();

    handler(findOne(tree, buttonLabelled("Ç")), "onClick")();

    expect(onSelectLetter).toHaveBeenCalledTimes(1);
    expect(onSelectLetter).toHaveBeenCalledWith("ç");
  });

  it("uses Turkish uppercase: i renders as dotted İ", () => {
    const { buttons } = render();

    expect(buttons.map((b) => textOf(b.props.children))).toContain("İ");
    expect(buttons.map((b) => textOf(b.props.children))).not.toContain("I");
  });

  it("disables letters not in the ring and marks only the active letter aria-current", () => {
    const { buttons } = render();
    const byLetter = Object.fromEntries(buttons.map((b) => [textOf(b.props.children), b]));

    expect(byLetter["Z"].props.disabled).toBe(true);
    expect(byLetter["A"].props.disabled).toBe(false);

    const current = buttons.filter((b) => b.props["aria-current"] === true);
    expect(current.map((b) => textOf(b.props.children))).toEqual(["Ç"]);
  });
});

describe("LetterRing — narrow screen (~400px) layout", () => {
  it("uses no fixed pixel widths other than the 44px touch target floor", () => {
    const { tree } = render();

    const fixedWidths = findAll(tree, () => true)
      .flatMap(classesOf)
      .filter((c) => /^(?:min-|max-)?w-(?:\d+|\[[^\]]+\])$/.test(c))
      .filter((c) => c !== "min-w-11");

    expect(fixedWidths).toEqual([]);
  });
});
