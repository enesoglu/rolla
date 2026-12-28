import { describe, expect, it } from "vitest";

import { TURKISH_ALPHABET } from "../../lib/alphabet";
import { createRing, markOutcome, selectLetter, type RingState } from "../../lib/ring";
import { findAll, findOne, textOf, type TreeElement } from "../../tests/support/element-tree";
import { LetterRing } from "./letter-ring";

/**
 * Only 7 letters are in play; each state has an example, and the rest of the
 * alphabet is rendered as not in game because it is not in the ring.
 */
function buildRing(): RingState {
  let ring = createRing(["a", "b", "c", "ç", "d", "e", "i"]);
  ring = markOutcome(ring, "a", "correct");
  ring = markOutcome(ring, "b", "wrong");
  ring = markOutcome(ring, "c", "passed");
  ring = selectLetter(ring, "ç");
  return ring; // d, e, i: idle
}

const platesIn = (tree: TreeElement) => findAll(tree, (el) => el.props.role === "img");

function render() {
  const tree = LetterRing({ ring: buildRing() });
  return { tree, plates: platesIn(tree) };
}

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("LetterRing — plates", () => {
  it("renders a plate for each of the 26 letters in alphabetical order", () => {
    const { plates } = render();

    expect(plates).toHaveLength(26);
    expect(plates.map((b) => textOf(b.props.children))).toEqual(
      TURKISH_ALPHABET.map((l) => l.toLocaleUpperCase("tr-TR")),
    );
  });

  it("has nothing to click or focus: play goes in order", () => {
    const { tree } = render();
    const interactive = findAll(
      tree,
      (el) =>
        el.type === "button" || el.props.onClick !== undefined || el.props.tabIndex !== undefined,
    );
    expect(interactive).toEqual([]);
  });

  it("places plates on the 8 × 7 CSS grid perimeter and a 12-word clue in the center", () => {
    const longClue =
      "Bir iki üç dört beş altı yedi sekiz dokuz on onbir oniki";
    const tree = LetterRing({
      ring: buildRing(),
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

  it("renders 25 letter plates and one empty plate in the last slot for a 25-letter alphabet", () => {
    const alphabet25 = TURKISH_ALPHABET.slice(0, 25);
    const tree = LetterRing({
      ring: buildRing(),
      alphabet: alphabet25,
    });

    expect(platesIn(tree)).toHaveLength(25);
    const empties = findAll(tree, (el) => el.props["data-state"] === "empty");
    expect(empties).toHaveLength(1);
    expect(empties[0].props.style).toMatchObject({ "--loop-row": 2, "--loop-col": 1 });
  });
});

describe("LetterRing — behavior preserved during migration", () => {
  it("uses Turkish uppercase: i renders as dotted İ", () => {
    const { plates } = render();

    expect(plates.map((b) => textOf(b.props.children))).toContain("İ");
    expect(plates.map((b) => textOf(b.props.children))).not.toContain("I");
  });

  it("shows letters not in the ring as not in game and marks only the active letter aria-current", () => {
    const { plates } = render();
    const byLetter = Object.fromEntries(plates.map((b) => [textOf(b.props.children), b]));

    expect(byLetter["Z"].props["data-state"]).toBe("not-in-game");
    expect(byLetter["A"].props["data-state"]).toBe("correct");

    const current = plates.filter((b) => b.props["aria-current"] === true);
    expect(current.map((b) => textOf(b.props.children))).toEqual(["Ç"]);
  });
});

describe("LetterRing — narrow screen (~400px) layout", () => {
  it("uses no fixed pixel widths", () => {
    const { tree } = render();

    const fixedWidths = findAll(tree, () => true)
      .flatMap(classesOf)
      .filter((c) => /^(?:min-|max-)?w-(?:\d+|\[[^\]]+\])$/.test(c));

    expect(fixedWidths).toEqual([]);
  });
});
