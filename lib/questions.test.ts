import { describe, expect, it } from "vitest";

import { pickOneQuestionPerLetter, type ActiveQuestion } from "./questions";

const q = (id: number, letter: string): ActiveQuestion => ({
  id,
  letter,
  clue: `clue-${id}`,
});

describe("pickOneQuestionPerLetter", () => {
  it("returns empty array for empty input", () => {
    expect(pickOneQuestionPerLetter([])).toEqual([]);
  });

  it("picks exactly one question when all questions share one letter", () => {
    const pool = [q(1, "ç"), q(2, "ç"), q(3, "ç")];
    const selected = pickOneQuestionPerLetter(pool);

    expect(selected).toHaveLength(1);
    expect(selected[0].letter).toBe("ç");
    expect(pool.some((p) => p.id === selected[0].id)).toBe(true);
  });

  it("picks one question per available letter and skips missing letters", () => {
    const pool = [q(1, "a"), q(2, "a"), q(3, "b")];
    const selected = pickOneQuestionPerLetter(pool);

    const letters = selected.map((s) => s.letter).sort();
    expect(letters).toEqual(["a", "b"]);
  });

  it("picks deterministically when rng is fixed", () => {
    const pool = [q(1, "ç"), q(2, "ç"), q(3, "ç")];

    expect(pickOneQuestionPerLetter(pool, () => 0)[0].id).toBe(1);
    expect(pickOneQuestionPerLetter(pool, () => 0.99)[0].id).toBe(3);
  });
});
