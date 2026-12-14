import { describe, expect, it } from "vitest";

import { createGuestFuse, GUEST_GAMES_PER_MINUTE_FUSE } from "./guest-fuse";

describe("guest fuse", () => {
  it("allows 60 guest starts in a minute and blows on the 61st", () => {
    expect(GUEST_GAMES_PER_MINUTE_FUSE).toBe(60);
    let now = Date.UTC(2026, 11, 14, 12, 0, 5);
    const fuse = createGuestFuse(() => now);
    const first = Array.from({ length: 60 }, () => fuse.record());
    expect(first.every((blown) => blown === false)).toBe(true);
    expect(fuse.record()).toBe(true);
    now += 60_000;
    expect(fuse.record()).toBe(false);
  });
});
