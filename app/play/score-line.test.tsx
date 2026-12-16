import { describe, expect, it } from "vitest";

import { createRing, markOutcome, selectLetter, tallyRing } from "../../lib/ring";
import { byTag, findAll, textOf } from "../../tests/support/element-tree";
import { ScoreLine } from "./score-line";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("ScoreLine", () => {
  it("displays correct, wrong and pass counts in separate colored words without a middle dot", () => {
    const line = ScoreLine({ correctCount: 6, wrongCount: 1, passCount: 2 });
    const words = findAll(line, byTag("span"));

    expect(textOf(line)).toBe("6 doğru 1 yanlış 2 pas");
    expect(textOf(line)).not.toContain("·");
    expect(words.map((w) => textOf(w))).toEqual(["6 doğru", "1 yanlış", "2 pas"]);
    expect(classesOf(words[0])).toContain("text-success");
    expect(classesOf(words[1])).toContain("text-danger");
    expect(classesOf(words[2])).toContain("text-warning");
  });

  it("shows zeros too (counters must be visible at game start)", () => {
    const line = ScoreLine({ correctCount: 0, wrongCount: 0, passCount: 0 });

    expect(textOf(line)).toBe("0 doğru 0 yanlış 0 pas");
  });

  it("updates counters derived from ring state after correct/wrong/passed", () => {
    // Same wiring as PlayClient: <ScoreLine {...tallyRing(ring)} />
    const show = (ring: ReturnType<typeof createRing>) => textOf(ScoreLine(tallyRing(ring)));

    let ring = createRing(["a", "b", "c"]);
    expect(show(ring)).toBe("0 doğru 0 yanlış 0 pas");

    ring = markOutcome(selectLetter(ring, "a"), "a", "correct");
    expect(show(ring)).toBe("1 doğru 0 yanlış 0 pas");

    ring = markOutcome(selectLetter(ring, "b"), "b", "wrong");
    expect(show(ring)).toBe("1 doğru 1 yanlış 0 pas");

    ring = markOutcome(selectLetter(ring, "c"), "c", "passed");
    expect(show(ring)).toBe("1 doğru 1 yanlış 1 pas");
  });
});
