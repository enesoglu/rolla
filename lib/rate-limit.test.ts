import { beforeEach, describe, expect, it } from "vitest";

import {
  createRateLimiter,
  RATE_LIMIT_ACTIONS,
  RATE_LIMITS_PER_MINUTE,
  RATE_LIMIT_WINDOW_MS,
  rateLimitResponse,
  type RateLimitAction,
} from "./rate-limit";

/**
 * Saat parametre: her test kendi dakikasını yaşar. t=0 bir pencerenin tam
 * başı, t=59_999 aynı pencerenin sonu.
 */

let t = 0;
let limiter = createRateLimiter(() => t);

beforeEach(() => {
  t = 0;
  limiter = createRateLimiter(() => t);
});

describe("rate limiter — sayaç", () => {
  it("limitin altındaki her istek geçer", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) {
      expect(limiter.check("game-start", "u1")).toEqual({ ok: true });
    }
  });

  it("limit dolunca sıradaki istek reddedilir", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) limiter.check("game-start", "u1");

    expect(limiter.check("game-start", "u1").ok).toBe(false);
  });

  it("yenilen pencerede sayaç sıfırdan başlar", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE.answer; i++) limiter.check("answer", "u1");
    expect(limiter.check("answer", "u1").ok).toBe(false);

    t = RATE_LIMIT_WINDOW_MS;

    expect(limiter.check("answer", "u1")).toEqual({ ok: true });
    // Sayaç gerçekten taze: yeni pencerede limit kadar istek yine geçer.
    for (let i = 1; i < RATE_LIMITS_PER_MINUTE.answer; i++) {
      expect(limiter.check("answer", "u1").ok).toBe(true);
    }
  });

  it("her kullanıcı kendi kovasını taşırır", () => {
    for (let i = 0; i < RATE_LIMITS_PER_MINUTE["game-start"]; i++) limiter.check("game-start", "u1");
    expect(limiter.check("game-start", "u1").ok).toBe(false);

    expect(limiter.check("game-start", "u2")).toEqual({ ok: true });
  });

  it("her eylem kendi kovasını taşırır", () => {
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
    if (decision.ok) throw new Error("reddedilmesi bekleniyordu");
    return decision.retryAfterSeconds;
  }

  it("pencerenin kalan saniyesidir, yuvarlanmış", () => {
    t = 1_000;
    expect(deny("game-start")).toBe(59);

    t = RATE_LIMIT_WINDOW_MS + 59_500;
    expect(deny("finish")).toBe(1);
  });

  it("pencere başındaysa tam pencere kadar söyler", () => {
    expect(deny("moderation")).toBe(60);
  });
});

describe("rate limiter — bellek bağlı kalır", () => {
  it("penceresi geçen anahtarlar sonraki herhangi bir istekte düşer", () => {
    // 100 kullanıcı bir dakika boyunca istek attı.
    for (let i = 0; i < 100; i++) limiter.check("answer", `u${i}`);
    expect(limiter.size).toBe(100);

    // Dakika doldu; aralarından hiçbiri dönmesin, tek bir yeni istek hepsini süpürür.
    t = RATE_LIMIT_WINDOW_MS;
    limiter.check("answer", "yeni");

    expect(limiter.size).toBe(1);
  });

  it("süpürme her kontrolde çalışır: boyut üye sayısıyla sınırlı kalır", () => {
    // Ardışık dakikalarda her seferinde yeni kullanıcılar.
    for (let minute = 0; minute < 5; minute++) {
      t = minute * RATE_LIMIT_WINDOW_MS;
      for (let i = 0; i < 10; i++) limiter.check("report", `dakika${minute}-u${i}`);
    }

    // 5 dakika × 10 kullanıcı attı; tutulan yalnız son pencerenin 10 anahtarı.
    expect(limiter.size).toBe(10);
  });
});

describe("limits — tek tablo", () => {
  it("kullanıcı başına dakikalık limitler kısa olarak durur", () => {
    expect(RATE_LIMITS_PER_MINUTE).toEqual({
      "game-start": 10,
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

  it("tabloda tanımsız eylem kalmaz: eylem listesiyle birebir", () => {
    expect(Object.keys(RATE_LIMITS_PER_MINUTE).sort()).toEqual([...RATE_LIMIT_ACTIONS].sort());
  });
});

describe("rateLimitResponse", () => {
  it("429 döner, Retry-After saniyedir, gövde ne zaman deneceğini söyler", async () => {
    const response = rateLimitResponse(37);

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("37");
    expect(await response.json()).toEqual({ error: "Çok fazla istek; 37 saniye sonra tekrar dene." });
  });
});
