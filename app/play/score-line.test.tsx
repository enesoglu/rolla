import { describe, expect, it } from "vitest";

import { createRing, markOutcome, selectLetter, tallyRing } from "../../lib/ring";
import { findAll, textOf } from "../../tests/support/element-tree";
import { ScoreLine } from "./score-line";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("ScoreLine", () => {
  it("renders three mini enamel state plates with marks and screen-reader counts", () => {
    const line = ScoreLine({ correctCount: 6, wrongCount: 1, passCount: 2 });
    const plates = findAll(line, (el) => el.props["data-state"] !== undefined);
    const spoken = findAll(line, (el) => classesOf(el).includes("sr-only")).map(textOf);

    expect(plates.map((p) => p.props["data-state"])).toEqual(["correct", "wrong", "passed"]);
    expect(plates.map((p) => textOf(p))).toEqual(["6", "1", "2"]);
    expect(spoken).toEqual(["6 doğru", "1 yanlış", "2 pas"]);
    expect(textOf(line)).not.toContain("·");
  });

  it("shows visible labels beside the plates in desktop stack layout", () => {
    const stack = ScoreLine({ correctCount: 6, wrongCount: 1, passCount: 2, layout: "stack" });
    const text = textOf(stack);
    expect(text).toContain("doğru");
    expect(text).toContain("yanlış");
    expect(text).toContain("pas");
  });

  it("shows zeros too (counters must be visible at game start)", () => {
    const line = ScoreLine({ correctCount: 0, wrongCount: 0, passCount: 0 });
    const spoken = findAll(line, (el) => classesOf(el).includes("sr-only")).map(textOf);

    expect(spoken).toEqual(["0 doğru", "0 yanlış", "0 pas"]);
  });

  it("updates counters derived from ring state after correct/wrong/passed", () => {
    const show = (ring: ReturnType<typeof createRing>) =>
      findAll(ScoreLine(tallyRing(ring)), (el) => classesOf(el).includes("sr-only")).map(textOf);

    let ring = createRing(["a", "b", "c"]);
    expect(show(ring)).toEqual(["0 doğru", "0 yanlış", "0 pas"]);

    ring = markOutcome(selectLetter(ring, "a"), "a", "correct");
    expect(show(ring)).toEqual(["1 doğru", "0 yanlış", "0 pas"]);

    ring = markOutcome(selectLetter(ring, "b"), "b", "wrong");
    expect(show(ring)).toEqual(["1 doğru", "1 yanlış", "0 pas"]);

    ring = markOutcome(selectLetter(ring, "c"), "c", "passed");
    expect(show(ring)).toEqual(["1 doğru", "1 yanlış", "1 pas"]);
  });
});
