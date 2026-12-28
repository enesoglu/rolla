import { describe, expect, it } from "vitest";

import {
  createRing,
  isActiveStatus,
  isComplete,
  markOutcome,
  pickNextLetter,
  selectLetter,
  tallyRing,
} from "./ring";
import { summarizeSession } from "./session";

describe("createRing", () => {
  it("initializes all letters as idle", () => {
    expect(createRing(["a", "ç"])).toEqual({ a: "idle", ç: "idle" });
  });
});

describe("selectLetter / markOutcome transition matrix", () => {
  it("allows passed -> active-passed -> correct", () => {
    let ring = createRing(["ç"]);
    ring = markOutcome(ring, "ç", "passed");
    expect(ring.ç).toBe("passed");

    ring = selectLetter(ring, "ç");
    expect(ring.ç).toBe("active-passed");
    expect(isActiveStatus(ring.ç)).toBe(true);

    ring = markOutcome(ring, "ç", "correct");
    expect(ring.ç).toBe("correct");
  });

  it("treats selectLetter/markOutcome after correct as no-ops", () => {
    let ring = createRing(["ç"]);
    ring = markOutcome(ring, "ç", "correct");

    expect(selectLetter(ring, "ç")).toEqual(ring);
    expect(markOutcome(ring, "ç", "wrong")).toEqual(ring);
  });

  it("returns the previously active letter to idle when another is selected", () => {
    let ring = createRing(["a", "b"]);
    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active");

    ring = selectLetter(ring, "b");
    expect(ring.a).toBe("idle");
    expect(ring.b).toBe("active");
  });

  it("keeps a passed letter yellow (passed) after a second look when another letter is selected", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    expect(ring.a).toBe("passed");

    // Second look at passed letter "a", then click away to "b" without answering.
    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active-passed");
    ring = selectLetter(ring, "b");
    expect(ring.a).toBe("passed");
    expect(ring.b).toBe("active");
    expect(tallyRing(ring).passCount).toBe(1);
  });

  it("keeps active-passed when re-selecting the already active passed letter", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    ring = selectLetter(ring, "a");
    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active-passed");

    ring = selectLetter(ring, "b");
    expect(ring.a).toBe("passed");
  });

  it("is a no-op for unknown letters", () => {
    const ring = createRing(["a"]);
    expect(selectLetter(ring, "z")).toEqual(ring);
    expect(markOutcome(ring, "z", "correct")).toEqual(ring);
  });
});

describe("isComplete", () => {
  it("returns true when all letters are terminal", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "wrong");
    expect(isComplete(ring)).toBe(true);
  });

  it("returns false while any letter is passed or active-passed", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "passed");
    expect(isComplete(ring)).toBe(false);

    ring = selectLetter(ring, "b");
    expect(isComplete(ring)).toBe(false);
  });

  it("returns true for an empty ring", () => {
    expect(isComplete(createRing([]))).toBe(true);
  });
});

describe("pickNextLetter", () => {
  const alphabet = ["a", "b", "ç", "d"];

  it("picks the first playable letter from the start", () => {
    const ring = createRing(alphabet);
    expect(pickNextLetter(ring, alphabet, null)).toBe("a");
  });

  it("skips terminal and missing letters", () => {
    let ring = createRing(["a", "ç"]);
    ring = markOutcome(ring, "a", "correct");
    expect(pickNextLetter(ring, alphabet, null)).toBe("ç");
  });

  it("advances in alphabet order and wraps around", () => {
    const ring = createRing(alphabet);
    expect(pickNextLetter(ring, alphabet, "b")).toBe("ç");
    expect(pickNextLetter(ring, alphabet, "d")).toBe("a");
  });

  it("returns null when no playable letters remain", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "correct");
    ring = markOutcome(ring, "b", "wrong");
    expect(pickNextLetter(ring, ["a", "b"], "a")).toBeNull();
  });
});

describe("tallyRing — live counters", () => {
  const zero = { correctCount: 0, wrongCount: 0, passCount: 0 };

  it("starts at zero for a fresh ring (idle letters are excluded)", () => {
    expect(tallyRing(createRing(["a", "b", "c"]))).toEqual(zero);
    expect(tallyRing(createRing([]))).toEqual(zero);
  });

  it("increments the corresponding counter on correct, wrong, and passed", () => {
    let ring = createRing(["a", "b", "c", "d"]);

    ring = markOutcome(ring, "a", "correct");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 0, passCount: 0 });

    ring = markOutcome(ring, "b", "wrong");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 1, passCount: 0 });

    ring = markOutcome(ring, "c", "passed");
    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 1, passCount: 1 });
  });

  it("moves a passed letter from passCount to correctCount when answered", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });

    ring = selectLetter(ring, "a");
    ring = markOutcome(ring, "a", "correct");

    expect(tallyRing(ring)).toEqual({ correctCount: 1, wrongCount: 0, passCount: 0 });
  });

  it("does not double-count passCount when re-passing the same letter", () => {
    let ring = createRing(["a"]);
    ring = markOutcome(ring, "a", "passed");
    ring = selectLetter(ring, "a");
    ring = markOutcome(ring, "a", "passed");

    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });
  });

  it("ignores operations on terminal letters", () => {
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

  it("excludes the active letter even if previously passed", () => {
    let ring = createRing(["a", "b"]);
    ring = markOutcome(ring, "a", "passed");
    ring = markOutcome(ring, "b", "passed");
    expect(tallyRing(ring).passCount).toBe(2);

    ring = selectLetter(ring, "a");
    expect(ring.a).toBe("active-passed");
    expect(tallyRing(ring)).toEqual({ correctCount: 0, wrongCount: 0, passCount: 1 });
  });

  it("matches server summarizeSession when no letter is active", () => {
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
