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

  it("dar ekranda küçülmek yerine satırlara sarılıyor", () => {
    const { tree } = render();
    const container = findOne(tree, byTag("div"));

    expect(classesOf(container)).toEqual(expect.arrayContaining(["flex", "flex-wrap"]));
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
