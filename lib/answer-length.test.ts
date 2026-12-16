import { describe, expect, it } from "vitest";

import { ANSWER_MAX_LENGTH, isAnswerTooLong } from "./answer-length";

describe("answer length limit", () => {
  it("accepts 100 characters and rejects 101", () => {
    expect(isAnswerTooLong("x".repeat(100))).toBe(false);
    expect(isAnswerTooLong("x".repeat(101))).toBe(true);
  });

  it("counts Unicode code points, not UTF-16 units: 100 emoji are allowed", () => {
    expect(isAnswerTooLong("🧿".repeat(100))).toBe(false);
    expect(isAnswerTooLong("🧿".repeat(101))).toBe(true);
  });

  it("keeps ANSWER_MAX_LENGTH at 100", () => {
    expect(ANSWER_MAX_LENGTH).toBe(100);
  });

  it("allows an empty answer (passes go through here too)", () => {
    expect(isAnswerTooLong("")).toBe(false);
  });
});
