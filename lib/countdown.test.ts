import { describe, expect, it } from "vitest";

import { GAME_DURATION_MS, isExpired, remainingSeconds } from "./countdown";

const started = 1_000_000;
const duration = 5 * 60 * 1000;

describe("remainingSeconds", () => {
  it("returns full duration at start", () => {
    expect(remainingSeconds(started, duration, started)).toBe(duration / 1000);
  });

  it("returns 0 at exact expiration", () => {
    expect(remainingSeconds(started, duration, started + duration)).toBe(0);
  });

  it("clamps to 0 after expiration", () => {
    expect(remainingSeconds(started, duration, started + duration + 10_000)).toBe(0);
  });
});

describe("isExpired", () => {
  it("returns false at start", () => {
    expect(isExpired(started, duration, started)).toBe(false);
  });

  it("returns true at exact expiration", () => {
    expect(isExpired(started, duration, started + duration)).toBe(true);
  });

  it("returns true after expiration", () => {
    expect(isExpired(started, duration, started + duration + 1)).toBe(true);
  });
});

it("GAME_DURATION_MS is 5 minutes", () => {
  expect(GAME_DURATION_MS).toBe(5 * 60 * 1000);
});
