import { beforeEach, describe, expect, it } from "vitest";

import {
  createRateLimiter,
  MAX_RATE_LIMIT_BUCKETS,
  RATE_LIMIT_ACTIONS,
  RATE_LIMITS_PER_MINUTE,
  RATE_LIMIT_WINDOW_MS,
  rateLimitResponse,
  type RateLimitAction,
} from "./rate-limit";

/**
 * Parameterized clock: each test controls its own minute. t=0 is the exact
 * start of a window, t=59_999 is the end of the same window.
 */

let t = 0;
let limiter = createRateLimiter(() => t);

beforeEach(() => {
  t = 0;
  limiter = createRateLimiter(() => t);
});

describe("rate limiter — counter", () => {
  it("allows every request up to the limit", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      expect(limiter.check("game-start", "u1")).toEqual({ ok: true });
    }
  });

  it("rejects the next request once the limit is reached", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) limiter.check("game-start", "u1");

    expect(limiter.check("game-start", "u1").ok).toBe(false);
  });

  it("resets the counter on the next window", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.answer; i++) limiter.check("answer", "u1");
    expect(limiter.check("answer", "u1").ok).toBe(false);

    t = RATE_LIMIT_WINDOW_MS;

    expect(limiter.check("answer", "u1")).toEqual({ ok: true });
    for (let i = 1; i < RATE_LIMITS_PER_MINUTE.answer; i++) {
      expect(limiter.check("answer", "u1").ok).toBe(true);
    }
  });

  it("tracks each user in their own bucket", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) limiter.check("game-start", "u1");
    expect(limiter.check("game-start", "u1").ok).toBe(false);

    expect(limiter.check("game-start", "u2")).toEqual({ ok: true });
  });

  it("tracks each action in its own bucket", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) limiter.check("game-start", "u1");
    expect(limiter.check("game-start", "u1").ok).toBe(false);

    expect(limiter.check("answer", "u1")).toEqual({ ok: true });
    expect(limiter.check("finish", "u1")).toEqual({ ok: true });
    expect(limiter.check("report", "u1")).toEqual({ ok: true });
    expect(limiter.check("moderation", "u1")).toEqual({ ok: true });
    expect(limiter.check("review", "u1")).toEqual({ ok: true });
    expect(limiter.check("admin-members", "u1")).toEqual({ ok: true });
  });
});

describe("rate limiter — Retry-After", () => {
  function deny(action: RateLimitAction, userId = "u1"): number {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE[action]; i++) limiter.check(action, userId);
    const decision = limiter.check(action, userId);
    if (decision.ok) throw new Error("expected rejection");
    return decision.retryAfterSeconds;
  }

  it("returns remaining seconds in the window, rounded up", () => {
    t = 1_000;
    expect(deny("game-start")).toBe(59);

    t = RATE_LIMIT_WINDOW_MS + 59_500;
    expect(deny("finish")).toBe(1);
  });

  it("returns full window at window start", () => {
    expect(deny("moderation")).toBe(60);
  });
});

describe("rate limiter — bounded memory", () => {
  it("drops expired keys on the next check", () => {
    for (let i = 0; i < 100; i++) limiter.check("answer", `u${i}`);
    expect(limiter.size).toBe(100);

    t = RATE_LIMIT_WINDOW_MS;
    limiter.check("answer", "fresh");

    expect(limiter.size).toBe(1);
  });

  it("sweeps on rollover across multiple minutes", () => {
    for (let minute = 0; minute < 5; minute++) {
      t = minute * RATE_LIMIT_WINDOW_MS;
      for (let i = 0; i < 10; i++) limiter.check("report", `m${minute}-u${i}`);
    }

    expect(limiter.size).toBe(10);
  });

  it("exports a default bucket cap of 10_000", () => {
    expect(MAX_RATE_LIMIT_BUCKETS).toBe(10_000);
  });

  it("rejects new keys fail-closed when maxBuckets is reached, still counts existing keys, and recovers next window", () => {
    let nowMs = 1_000;
    const capped = createRateLimiter(() => nowMs, 3);

    expect(capped.check("game-start", "u1")).toEqual({ ok: true });
    expect(capped.check("game-start", "u2")).toEqual({ ok: true });
    expect(capped.check("game-start", "u3")).toEqual({ ok: true });
    expect(capped.size).toBe(3);

    // New key is rejected fail-closed without growing the map.
    expect(capped.check("game-start", "u4")).toEqual({ ok: false, retryAfterSeconds: 59 });
    expect(capped.size).toBe(3);

    // Existing key continues to be counted normally up to its limit.
    for (let i = 1; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      expect(capped.check("game-start", "u1")).toEqual({ ok: true });
    }
    expect(capped.check("game-start", "u1")).toEqual({ ok: false, retryAfterSeconds: 59 });

    // Next window clears buckets and restores capacity for new keys.
    nowMs = RATE_LIMIT_WINDOW_MS;
    expect(capped.check("game-start", "u4")).toEqual({ ok: true });
    expect(capped.size).toBe(1);
  });
});

describe("limits — single table", () => {
  it("matches expected per-minute limits", () => {
    expect(RATE_LIMITS_PER_MINUTE).toEqual({
      "game-start": 10,
      "game-resume": 60,
      answer: 180,
      finish: 20,
      report: 30,
      moderation: 60,
      review: 60,
      "admin-members": 30,
      "guest-game-start": 5,
      "guest-answer": 180,
      "guest-finish": 20,
      "site-mode": 30,
    });
  });

  it("covers every action in RATE_LIMIT_ACTIONS", () => {
    expect(Object.keys(RATE_LIMITS_PER_MINUTE).sort()).toEqual([...RATE_LIMIT_ACTIONS].sort());
  });
});

describe("rateLimitResponse", () => {
  it("returns 429 with Retry-After header and retry delay in body", async () => {
    const response = rateLimitResponse(37);

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("37");
    expect(await response.json()).toEqual({ error: "Too many requests; try again in 37 seconds." });
  });
});
