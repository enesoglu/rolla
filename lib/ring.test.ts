import { describe, expect, it } from "vitest";

import { createRing, isComplete, markOutcome, selectLetter } from "./ring";

describe("createRing", () => {
  it("tüm harfleri idle olarak başlatır", () => {
    expect(createRing(["a", "ç"])).toEqual({ a: "idle", ç: "idle" });
  });
});

describe("selectLetter / markOutcome geçiş matrisi", () => {
  it("passed -> active -> correct geçerlidir", () => {
    let ring = createRing(["ç"]);
    ring = markOutcome(ring, "ç", "passed");
    expect(ring.ç).toBe("passed");

    ring = selectLetter(ring, "ç");
    expect(ring.ç).toBe("active");

    ring = markOutcome(ring, "ç", "correct");
    expect(ring.ç).toBe("correct");
  });

  it("correct sonrası selectLetter/markOutcome no-op'tur", () => {
    let ring = createRing(["ç"]);
    ring = markOutcome(ring, "ç", "correct");

    expect(selectLetter(ring, "ç")).toEqual(ring);
    expect(markOutcome(ring, "ç", "wrong")).toEqual(ring);
  });

  it("başka bir harf seçilince önceki active harf idle'a döner", () => {
    let ring = createRing(["a", "b"]);
    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active");

    ring = selectLetter(ring, "b");
    expect(ring.a).toBe("idle");
    expect(ring.b).toBe("active");
  });

  it("bilinmeyen harf için no-op'tur", () => {
    const ring = createRing(["a"]);
    expect(selectLetter(ring, "z")).toEqual(ring);
    expect(markOutcome(ring, "z", "correct")).toEqual(ring);
  });
});

describe("isComplete", () => {
  it("tüm harfler terminalken true döner", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "wrong");
    expect(isComplete(ring)).toBe(true);
  });

  it("passed olan harf varken false döner", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "passed");
    expect(isComplete(ring)).toBe(false);
  });

  it("boş halkada true döner (dejenere durum)", () => {
    expect(isComplete(createRing([]))).toBe(true);
  });
});
