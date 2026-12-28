/**
 * Application-level rate limiting: per user (or client IP for guests), per
 * action, per minute. Prevents a single member or misbehaving client from
 * flooding the database, report queue, or memory while leaving normal play
 * untouched.
 *
 * In-memory, single-process: the app runs as one container, so counters live in
 * process memory with no external dependencies. Process restarts reset the
 * counters, which is acceptable since the goal is throttling sustained bursts.
 *
 * Fixed 60-second clock-aligned window (`floor(t / WINDOW_MS)`): simple
 * arithmetic for both counting and computing `Retry-After`.
 */
import { NextResponse } from "next/server";

/** Action names: single list reported to the rate limiter by endpoints. */
export const RATE_LIMIT_ACTIONS = [
  "game-start",
  "game-resume",
  "answer",
  "finish",
  "report",
  "moderation",
  "review",
  "admin-members",
  "guest-game-start",
  "guest-answer",
  "guest-finish",
  "site-mode",
] as const;

export type RateLimitAction = (typeof RATE_LIMIT_ACTIONS)[number];

/** Per-key limits per minute — single source of truth. */
export const RATE_LIMITS_PER_MINUTE: Record<RateLimitAction, number> = {
  "game-start": 10,
  /** Looking for a running game when the play page opens: users and guests alike. */
  "game-resume": 60,
  answer: 180,
  finish: 20,
  report: 30,
  moderation: 60,
  /**
   * Review queue: GET (next question) and POST (verdict) share one bucket;
   * 60/min = 30 verdicts/min, well above human reading speed.
   */
  review: 60,
  /**
   * Member revocation preview (GET) and execution (POST) share one admin
   * bucket: 30/min = 15 full preview+confirm cycles.
   */
  "admin-members": 30,
  /** Guests are counted per client IP, not per user (lib/guest.ts clientIp). */
  "guest-game-start": 5,
  "guest-answer": 180,
  "guest-finish": 20,
  /** Admin site-mode switch. */
  "site-mode": 30,
};

/** Window length in ms; also the unit for limits. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** Upper bound on tracked keys per window to cap process memory growth. */
export const MAX_RATE_LIMIT_BUCKETS = 10_000;

/** `ok: false` = rejected; the window resets after `retryAfterSeconds`. */
export type RateLimitDecision = { ok: true } | { ok: false; retryAfterSeconds: number };

export type RateLimiter = {
  check(action: RateLimitAction, userId: string): RateLimitDecision;
  /** Number of keys currently held in memory. */
  readonly size: number;
};

type Entry = {
  /** Start of the window this counter belongs to (ms). */
  windowStart: number;
  count: number;
};

export function createRateLimiter(
  now: () => number = () => Date.now(),
  maxBuckets: number = MAX_RATE_LIMIT_BUCKETS,
): RateLimiter {
  const buckets = new Map<string, Entry>();
  /** Window of the last sweep; -1 = not swept yet. */
  let sweptWindow = -1;

  return {
    get size() {
      return buckets.size;
    },

    check(action, userId) {
      const at = now();
      const windowStart = Math.floor(at / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;

      // Sweep on window rollover: clear the map once without scanning every key
      // or maintaining a background timer.
      if (sweptWindow !== windowStart) {
        buckets.clear();
        sweptWindow = windowStart;
      }

      const key = `${action}:${userId}`;
      const limit = RATE_LIMITS_PER_MINUTE[action];
      const entry = buckets.get(key);
      const windowEnd = windowStart + RATE_LIMIT_WINDOW_MS;

      if (entry === undefined) {
        if (buckets.size >= maxBuckets) {
          return { ok: false, retryAfterSeconds: Math.ceil((windowEnd - at) / 1000) };
        }
        buckets.set(key, { windowStart, count: 1 });
        return { ok: true };
      }

      if (entry.windowStart !== windowStart) {
        buckets.set(key, { windowStart, count: 1 });
        return { ok: true };
      }

      if (entry.count >= limit) {
        // Rejected requests do not increment the counter.
        return { ok: false, retryAfterSeconds: Math.ceil((windowEnd - at) / 1000) };
      }

      entry.count += 1;
      return { ok: true };
    },
  };
}

/** Singleton rate limiter using the production clock. */
export const rateLimiter = createRateLimiter();

/**
 * 429 response with `Retry-After` in seconds. Returned before any DB writes
 * in route handlers.
 */
export function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: `Too many requests; try again in ${retryAfterSeconds} seconds.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
