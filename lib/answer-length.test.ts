import { describe, expect, it } from "vitest";

import { ANSWER_MAX_LENGTH, isAnswerTooLong } from "./answer-length";

describe("answer length limit", () => {
  it("100 karakter kabul, 101 reddiştir", () => {
    expect(isAnswerTooLong("x".repeat(100))).toBe(false);
    expect(isAnswerTooLong("x".repeat(101))).toBe(true);
  });

  it("100 KARAKTER sayılır, 100 UTF-16 birimi değil: 100 emoji kısa kalır", () => {
    // 100 emoji, `.length` için 200'dür; Postgres'in karakter sayacıyla aynı
    // ölçü kullanılmazsa kutu, sunucunun kabul ettiği bir cevabı bloklardı.
    expect(isAnswerTooLong("🧿".repeat(100))).toBe(false);
    expect(isAnswerTooLong("🧿".repeat(101))).toBe(true);
  });

  it("sabit duruyor: kutu ve sunucu bu sayı üzerinden anlaşıyor", () => {
    expect(ANSWER_MAX_LENGTH).toBe(100);
  });

  it("boş cevap kısa sayılır (pas da buradan geçer)", () => {
    expect(isAnswerTooLong("")).toBe(false);
  });
});
