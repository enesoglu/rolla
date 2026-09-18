import { describe, expect, it } from "vitest";

import {
  createRing,
  isComplete,
  markOutcome,
  pickNextLetter,
  selectLetter,
  tallyRing,
} from "./ring";
import { summarizeSession } from "./session";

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

describe("pickNextLetter", () => {
  const alphabet = ["a", "b", "ç", "d"];

  it("başlangıçtan alfabe sırasında ilk oynanabilir harfi bulur", () => {
    const ring = createRing(alphabet);
    expect(pickNextLetter(ring, alphabet, null)).toBe("a");
  });

  it("terminal ve oynanamaz (halkada olmayan) harfleri atlar", () => {
    let ring = createRing(["a", "ç"]);
    ring = markOutcome(ring, "a", "correct");
    expect(pickNextLetter(ring, alphabet, null)).toBe("ç");
  });

  it("mevcut harften sonra alfabetik sırayla devam eder ve sarmalanır", () => {
    const ring = createRing(alphabet);
    expect(pickNextLetter(ring, alphabet, "b")).toBe("ç");
    expect(pickNextLetter(ring, alphabet, "d")).toBe("a");
  });

  it("oynanabilir harf kalmadıysa null döner", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "wrong");
    expect(pickNextLetter(ring, ["a", "b"], "a")).toBeNull();
  });
});

describe("tallyRing — canlı sayaçlar", () => {
  const zero = { correctCount: 0, wrongCount: 0, passCount: 0 };

  it("yeni halkada hepsi sıfır (idle harfler sayılmaz)", () => {
    expect(tallyRing(createRing(["a", "b", "c"]))).toEqual(zero);
    expect(tallyRing(createRing([]))).toEqual(zero);
  });

  it("doğru, yanlış ve pas sonrası ilgili sayaç tam bir artıyor", () => {
    let ring = createRing(["a", "b", "c", "d"]);

    ring = markOutcome(ring, "a", "correct");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 0, passCount: 0 });

    ring = markOutcome(ring, "b", "wrong");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 1, passCount: 0 });

    ring = markOutcome(ring, "c", "passed");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 1, passCount: 1 });
  });

  it("pas geçilen harf sonradan cevaplanınca Pas'tan düşüp Doğru'ya ekleniyor", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });

    ring = selectLetter(ring, "a");
    ring = markOutcome(ring, "a", "correct");

    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 0, passCount: 0 });
  });

  it("aynı harf yeniden pas geçilince Pas iki kez sayılmıyor", () => {
    let ring = createRing(["a"]);
    ring = markOutcome(ring, "a", "passed");
    ring = selectLetter(ring, "a");
    ring = markOutcome(ring, "a", "passed");

    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });
  });

  it("terminal harfe yapılan sonraki işlemler (no-op) sayaçları değiştirmez", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "wrong");
    const before = tallyRing(ring);

    ring = markOutcome(ring, "a", "wrong");
    ring = markOutcome(ring, "b", "correct");
    ring = markOutcome(ring, "a", "passed");
    ring = selectLetter(ring, "a");

    expect(tallyRing(ring)).toEqual(before);
    expect(before).toEqual({ correctCount: 1, wrongCount: 1, passCount: 0 });
  });

  it("aktif harf hiçbir sayaca girmez — daha önce pas geçilmiş olsa bile (halkada görünen neyse o)", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    ring = markOutcome(ring, "b", "passed");
    expect(tallyRing(ring).passCount).toBe(2);

    // Pas geçilmiş "a"ya dönüldü: halkada aktif görünüyor, sayaçta yok.
    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active");
    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });
  });

  it("aktif olmayan harfler çözüldüğünde sunucunun bitiş sayımıyla birebir aynı", () => {
    let ring = createRing(["a", "b", "c", "ç", "d"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "correct");
    ring = markOutcome(ring, "c", "wrong");
    ring = markOutcome(ring, "ç", "passed");
    ring = markOutcome(ring, "d", "passed");

    const serverSummary = summarizeSession([
      { outcome: "correct" },
      { outcome: "correct" },
      { outcome: "wrong" },
      { outcome: "passed" },
      { outcome: "passed" },
    ]);

    expect(tallyRing(ring)).toEqual(serverSummary);
  });
});
