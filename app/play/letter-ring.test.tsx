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
 * Halkada sadece 7 harf oynanıyor; her durumdan bir örnek var, alfabenin
 * kalanı halkada olmadığı için pasif (disabled) çiziliyor.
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

describe("LetterRing — dokunma hedefleri", () => {
  it("alfabedeki 26 harfin her biri için bir buton çiziyor, alfabe sırasında", () => {
    const { buttons } = render();

    expect(buttons).toHaveLength(26);
    expect(buttons.map((b) => textOf(b.props.children))).toEqual(
      TURKISH_ALPHABET.map((l) => l.toLocaleUpperCase("tr-TR")),
    );
  });

  it("her buton, her durumda en az 44×44 (min-h-11 / min-w-11 = 2.75rem)", () => {
    const { buttons } = render();

    // Hem oynanabilir (idle/active/correct/wrong/passed) hem pasif harfler.
    expect(buttons.some((b) => b.props.disabled === true)).toBe(true);
    expect(buttons.some((b) => b.props.disabled === false)).toBe(true);

    for (const button of buttons) {
      expect(classesOf(button), textOf(button.props.children)).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("8 × 7 CSS grid halkasında plakaları kenara, 12 kelimelik ipucunu ortaya yerleştirir", () => {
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
    expect(textOf(clueBox)).toBe(longClue);
  });

  it("25 harfli alfabede 25 harf düğmesi ve son yuvada tek bir boş plaka çizer", () => {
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

describe("LetterRing — davranış taşınırken korundu", () => {
  it("dokunulan harf onSelectLetter'a iletiliyor", () => {
    const { tree, onSelectLetter } = render();

    handler(findOne(tree, buttonLabelled("Ç")), "onClick")();

    expect(onSelectLetter).toHaveBeenCalledTimes(1);
    expect(onSelectLetter).toHaveBeenCalledWith("ç");
  });

  it("Türkçe büyük harf: i noktalı İ olarak görünüyor", () => {
    const { buttons } = render();

    expect(buttons.map((b) => textOf(b.props.children))).toContain("İ");
    expect(buttons.map((b) => textOf(b.props.children))).not.toContain("I");
  });

  it("halkada olmayan harf pasif, sadece aktif harf aria-current", () => {
    const { buttons } = render();
    const byLetter = Object.fromEntries(buttons.map((b) => [textOf(b.props.children), b]));

    expect(byLetter["Z"].props.disabled).toBe(true);
    expect(byLetter["A"].props.disabled).toBe(false);

    const current = buttons.filter((b) => b.props["aria-current"] === true);
    expect(current.map((b) => textOf(b.props.children))).toEqual(["Ç"]);
  });
});

describe("LetterRing — dar ekran (~400px) düzeni", () => {
  it("sabit piksel genişliği yok: tek meşru sabit 44px dokunma tabanı", () => {
    const { tree } = render();

    const fixedWidths = findAll(tree, () => true)
      .flatMap(classesOf)
      .filter((c) => /^(?:min-|max-)?w-(?:\d+|\[[^\]]+\])$/.test(c))
      .filter((c) => c !== "min-w-11");

    expect(fixedWidths).toEqual([]);
  });
});
