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

  it("releases a reserved slot once and only within the same minute", () => {
    let now = Date.UTC(2026, 11, 14, 12, 0, 5);
    const fuse = createGuestFuse(() => now);
    const slots = Array.from({ length: GUEST_GAMES_PER_MINUTE_FUSE }, () => fuse.reserve());
    expect(slots.every((slot) => slot.ok)).toBe(true);

    const last = slots[slots.length - 1];
    if (!last.ok) throw new Error("expected reservation");
    last.release();
    last.release();

    const replacement = fuse.reserve();
    expect(replacement.ok).toBe(true);
    expect(fuse.reserve().ok).toBe(false);

    now += 60_000;
    const nextWindow = Array.from({ length: GUEST_GAMES_PER_MINUTE_FUSE }, () => fuse.reserve());
    expect(nextWindow.every((slot) => slot.ok)).toBe(true);
    if (!replacement.ok) throw new Error("expected reservation");
    replacement.release();
    expect(fuse.reserve().ok).toBe(false);
  });
});
