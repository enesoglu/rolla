/**
 * Guests: players who have not signed in. A guest is a random key in an
 * HttpOnly cookie; the game row stores only its SHA-256, so a database leak
 * does not hand out anyone's games. The cookie is a bearer secret: whoever
 * holds it owns those guest games, nothing more.
 */
import { createHash, randomBytes } from "node:crypto";

export const GUEST_COOKIE = "rolla_guest";

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
/** 32 random bytes as unpadded base64url. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newGuestKey(): string {
  return randomBytes(32).toString("base64url");
}

export function hashGuestKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** The guest key from the request's cookies; anything malformed counts as none. */
export function readGuestKey(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== GUEST_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return KEY_PATTERN.test(value) ? value : null;
  }
  return null;
}

export function guestCookie(key: string) {
  return {
    name: GUEST_COOKIE,
    value: key,
    options: {
      httpOnly: true as const,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/" as const,
      maxAge: ONE_YEAR_SECONDS,
    },
  };
}

/**
 * The visitor's IP as the reverse proxy reports it. The proxy always overwrites this
 * header (Cloudflare's CF-Connecting-IP for requests from Cloudflare, the TCP
 * peer otherwise) and the app listens only on localhost, so a visitor cannot
 * set it. Without it (local development) every guest shares one key.
 */
export function clientIp(request: Request): string {
  const ip = request.headers.get("x-rolla-client-ip")?.trim();
  if (!ip) {
    warnMissingHeaderOnce();
    return "unknown";
  }
  return ip.includes(":") ? ipv6Slash64(ip) : ip;
}

let warnedMissingHeader = false;

/** In production a missing header means the proxy is misconfigured: every guest would share one bucket. */
function warnMissingHeaderOnce(): void {
  if (warnedMissingHeader || process.env.NODE_ENV !== "production") return;
  warnedMissingHeader = true;
  console.warn("[guest] x-rolla-client-ip header missing: all guests share one rate-limit bucket. Check the reverse proxy config.");
}

/**
 * One IPv6 host usually owns a whole /64, so keying by the full address would
 * give it 2^64 buckets. The first four groups, expanded, are the key.
 */
function ipv6Slash64(ip: string): string {
  const [head, tail] = ip.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail === undefined ? [] : tail ? tail.split(":") : [];
  const missing = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array(Math.max(0, missing)).fill("0"), ...tailGroups];
  const prefix = groups.slice(0, 4).map((g) => (g.replace(/^0+(?=.)/, "") || "0").toLocaleLowerCase("tr-TR"));
  return `${prefix.join(":")}::/64`;
}
