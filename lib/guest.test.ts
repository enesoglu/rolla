import { describe, expect, it } from "vitest";

import { clientIp, GUEST_COOKIE, guestCookie, hashGuestKey, newGuestKey, readGuestKey } from "./guest";

const VALID = "A".repeat(42) + "_";

function withCookie(cookie: string | null, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/game", {
    method: "POST",
    headers: { ...(cookie === null ? {} : { cookie }), ...headers },
  });
}

describe("readGuestKey", () => {
  it("finds a valid key among other cookies", () => {
    expect(readGuestKey(withCookie(`a=1; ${GUEST_COOKIE}=${VALID}; b=2`))).toBe(VALID);
  });

  it.each([
    ["missing", null],
    ["too short", `${GUEST_COOKIE}=abc`],
    ["too long", `${GUEST_COOKIE}=${"A".repeat(200)}`],
    ["padding", `${GUEST_COOKIE}=${"A".repeat(42)}=`],
    ["other cookie only", "rolla_guestx=" + VALID],
  ])("returns null when the cookie is %s", (_name, cookie) => {
    expect(readGuestKey(withCookie(cookie))).toBeNull();
  });
});

describe("newGuestKey", () => {
  it("makes keys readGuestKey accepts, different every time", () => {
    const a = newGuestKey();
    const b = newGuestKey();
    expect(readGuestKey(withCookie(`${GUEST_COOKIE}=${a}`))).toBe(a);
    expect(a).not.toBe(b);
  });
});

describe("hashGuestKey", () => {
  it("is 64 hex characters and stable", () => {
    expect(hashGuestKey("x")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashGuestKey("x")).toBe(hashGuestKey("x"));
    expect(hashGuestKey("x")).not.toBe(hashGuestKey("y"));
  });
});

describe("guestCookie", () => {
  it("is HttpOnly, Lax, site-wide and lasts a year", () => {
    const c = guestCookie(VALID);
    expect(c).toMatchObject({
      name: GUEST_COOKIE,
      value: VALID,
      options: { httpOnly: true, sameSite: "lax", path: "/", maxAge: 365 * 24 * 60 * 60 },
    });
  });
});

describe("clientIp", () => {
  it("reads the header the reverse proxy sets", () => {
    expect(clientIp(withCookie(null, { "x-rolla-client-ip": " 203.0.113.7 " }))).toBe("203.0.113.7");
  });

  it("falls back to one shared key without the header", () => {
    expect(clientIp(withCookie(null))).toBe("unknown");
  });
});
