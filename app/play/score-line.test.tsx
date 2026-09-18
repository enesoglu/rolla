import { describe, expect, it } from "vitest";

import { createRing, markOutcome, selectLetter, tallyRing } from "../../lib/ring";
import { textOf } from "../../tests/support/element-tree";
import { ScoreLine } from "./score-line";

describe("ScoreLine", () => {
  it("Doğru / Yanlış / Pas sayaçlarını bitiş ekranıyla aynı biçimde gösteriyor", () => {
    const line = ScoreLine({ correctCount: 12, wrongCount: 3, passCount: 4 });

    expect(textOf(line)).toBe("Doğru: 12 · Yanlış: 3 · Pas: 4");
  });

  it("sıfırları da gösteriyor (oyun başında sayaçlar görünür olmalı)", () => {
    const line = ScoreLine({ correctCount: 0, wrongCount: 0, passCount: 0 });

    expect(textOf(line)).toBe("Doğru: 0 · Yanlış: 0 · Pas: 0");
  });

  it("halka durumundan türetilen sayaçlar doğru/yanlış/pas sonrası ekranda güncelleniyor", () => {
    // PlayClient'ın yaptığı bağlantının aynısı: <ScoreLine {...tallyRing(ring)} />
    const show = (ring: ReturnType<typeof createRing>) => textOf(ScoreLine(tallyRing(ring)));

    let ring = createRing(["a", "b", "c"]);
    expect(show(ring)).toBe("Doğru: 0 · Yanlış: 0 · Pas: 0");

    ring = markOutcome(selectLetter(ring, "a"), "a", "correct");
    expect(show(ring)).toBe("Doğru: 1 · Yanlış: 0 · Pas: 0");

    ring = markOutcome(selectLetter(ring, "b"), "b", "wrong");
    expect(show(ring)).toBe("Doğru: 1 · Yanlış: 1 · Pas: 0");

    ring = markOutcome(selectLetter(ring, "c"), "c", "passed");
    expect(show(ring)).toBe("Doğru: 1 · Yanlış: 1 · Pas: 1");
  });
});
