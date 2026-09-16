import { describe, expect, it } from "vitest";

import { GAME_DURATION_MS, isExpired, remainingSeconds } from "./countdown";

const started = 1_000_000;
const duration = 5 * 60 * 1000;

describe("remainingSeconds", () => {
  it("başlangıçta tam süreyi döner", () => {
    expect(remainingSeconds(started, duration, started)).toBe(duration / 1000);
  });

  it("tam bitiş anında sıfır döner", () => {
    expect(remainingSeconds(started, duration, started + duration)).toBe(0);
  });

  it("bitişten sonra negatife düşmez, sıfırda kalır", () => {
    expect(remainingSeconds(started, duration, started + duration + 10_000)).toBe(0);
  });
});

describe("isExpired", () => {
  it("başlangıçta false döner", () => {
    expect(isExpired(started, duration, started)).toBe(false);
  });

  it("tam bitiş anında true döner", () => {
    expect(isExpired(started, duration, started + duration)).toBe(true);
  });

  it("bitişten sonra true döner", () => {
    expect(isExpired(started, duration, started + duration + 1)).toBe(true);
  });
});

it("GAME_DURATION_MS 5 dakikadır", () => {
  expect(GAME_DURATION_MS).toBe(5 * 60 * 1000);
});
