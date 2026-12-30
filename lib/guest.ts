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
 * The visitor's IP as reported by the reverse proxy. The reverse proxy always
 * overwrites this header (e.g. Cloudflare's CF-Connecting-IP or the TCP peer)
 * and the app listens only on localhost, so a visitor cannot spoof it. Without
 * it (local development) every guest shares one bucket.
 */
export function clientIp(request: Request): string {
  const ip = request.headers.get("x-rolla-client-ip")?.trim();
  if (!ip) {
    warnMissingHeaderOnce();
    return "unknown";
  }
  if (!ip.includes(":")) return ip;
  return extractMappedIpv4(ip) ?? ipv6Slash64(ip);
}

let warnedMissingHeader = false;

/** In production a missing header means the proxy is misconfigured: every guest would share one bucket. */
function warnMissingHeaderOnce(): void {
  if (warnedMissingHeader || process.env.NODE_ENV !== "production") return;
  warnedMissingHeader = true;
  console.warn("[guest] x-rolla-client-ip header missing: all guests share one rate-limit bucket. Check the reverse proxy config.");
}

function parseHexGroup(group: string): number | null {
  if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
  return Number.parseInt(group, 16);
}

function parseIpv4Tail(segment: string): [number, number] | null {
  const octets = segment.split(".");
  if (octets.length !== 4) return null;
  const nums: number[] = [];
  for (const octet of octets) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(octet)) return null;
    const n = Number(octet);
    if (n > 255) return null;
    nums.push(n);
  }
  return [(nums[0] << 8) | nums[1], (nums[2] << 8) | nums[3]];
}

function parseIpv6Groups(ip: string): number[] | null {
  const parts = ip.split("::");
  if (parts.length > 2) return null;

  const [head, tail] = parts;
  const headRaw = head ? head.split(":") : [];
  const tailRaw = tail === undefined ? [] : tail ? tail.split(":") : [];

  let ipv4Tail: [number, number] | null = null;
  const lastPart = tail === undefined ? headRaw : tailRaw;
  if (lastPart.length > 0 && lastPart[lastPart.length - 1].includes(".")) {
    ipv4Tail = parseIpv4Tail(lastPart.pop()!);
    if (ipv4Tail === null) return null;
  }

  const headNums: number[] = [];
  for (const g of headRaw) {
    const n = parseHexGroup(g);
    if (n === null) return null;
    headNums.push(n);
  }
  const tailNums: number[] = [];
  for (const g of tailRaw) {
    const n = parseHexGroup(g);
    if (n === null) return null;
    tailNums.push(n);
  }
  if (ipv4Tail !== null) {
    (tail === undefined ? headNums : tailNums).push(...ipv4Tail);
  }

  if (tail === undefined) {
    return headNums.length === 8 ? headNums : null;
  }
  const missing = 8 - headNums.length - tailNums.length;
  if (missing < 1) return null;
  return [...headNums, ...Array<number>(missing).fill(0), ...tailNums];
}

/**
 * Canonicalizes an IPv4-mapped IPv6 address (`::ffff:0:0/96`, dotted-quad or
 * pure hex) to its IPv4 address so distinct IPv4 clients do not collide in
 * `0:0:0:0::/64`.
 */
function extractMappedIpv4(ip: string): string | null {
  const groups = parseIpv6Groups(ip);
  if (groups === null) return null;
  if (
    groups[0] !== 0 ||
    groups[1] !== 0 ||
    groups[2] !== 0 ||
    groups[3] !== 0 ||
    groups[4] !== 0 ||
    groups[5] !== 0xffff
  ) {
    return null;
  }
  const hi = groups[6];
  const lo = groups[7];
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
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
  const prefix = groups.slice(0, 4).map((g) => (g.replace(/^0+(?=.)/, "") || "0").toLocaleLowerCase("en-US"));
  return `${prefix.join(":")}::/64`;
}
