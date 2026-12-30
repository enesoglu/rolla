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

describe("clientIp — IPv6 is keyed by its /64", () => {
  const ipOf = (value: string) => clientIp(withCookie(null, { "x-rolla-client-ip": value }));

  it("puts two addresses from one /64 in the same bucket", () => {
    expect(ipOf("2001:db8:1:2:aaaa::1")).toBe(ipOf("2001:db8:1:2:ffff:ffff:ffff:ffff"));
    expect(ipOf("2001:db8:1:2::5")).toBe("2001:db8:1:2::/64");
  });

  it("separates different /64s, including compressed forms", () => {
    expect(ipOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipOf("2001:db8:0:1::1")).not.toBe(ipOf("2001:db8::1"));
    expect(ipOf("::1")).toBe("0:0:0:0::/64");
  });

  it("leaves IPv4 alone", () => {
    expect(ipOf("203.0.113.7")).toBe("203.0.113.7");
  });

  it("canonicalizes IPv4-mapped IPv6 addresses to IPv4 so distinct clients stay separate", () => {
    expect(ipOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipOf("::FFFF:203.0.113.7")).toBe(ipOf("203.0.113.7"));
    expect(ipOf("0:0:0:0:0:ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipOf("::ffff:cb00:7107")).toBe("203.0.113.7");
    expect(ipOf("::ffff:198.51.100.8")).toBe("198.51.100.8");
    expect(ipOf("::ffff:203.0.113.7")).not.toBe(ipOf("::ffff:198.51.100.8"));
    expect(ipOf("::ffff:203.0.113.7")).not.toBe(ipOf("::1"));
  });
});

describe("clientIp — missing header in production", () => {
  it("warns once so a broken proxy setup is visible", async () => {
    const { vi } = await import("vitest");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    try {
      clientIp(withCookie(null));
      clientIp(withCookie(null));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("x-rolla-client-ip");
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });
});
