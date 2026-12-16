/**
 * The one door for player endpoints: turns a request into a signed-in user, a
 * guest, or the response that refuses it. Order, same for every endpoint:
 *
 * 1. Closed site → 503, unless the caller is a moderator or admin.
 * 2. Signed in → the user. A guest cookie they still carry is ignored.
 * 3. Site not open, or the endpoint is for members only → 401.
 * 4. Guest cookie → that guest. No cookie → a new key when the endpoint may
 *    issue one (game start), otherwise 401.
 *
 * Kept out of the route files so `auth()` stays the only thing tests mock.
 */
import { NextResponse } from "next/server";

import { auth } from "../auth";
import type { GameOwner } from "./create-game";
import { clientIp, hashGuestKey, newGuestKey, readGuestKey } from "./guest";
import { checkModerationAccess } from "./moderation-access";
import { getSiteMode } from "./site-mode";

export type PlayerGate =
  | {
      ok: true;
      owner: GameOwner;
      /** Rate-limit key: the user id, or the guest's client IP. */
      rateKey: string;
      guest: boolean;
      /** Set when this request issued a new guest key: the route must set the cookie. */
      newGuestKey: string | null;
    }
  | { ok: false; response: NextResponse };

export const MAINTENANCE_RESPONSE_BODY = { error: "Site under maintenance" };

const closed = () => NextResponse.json(MAINTENANCE_RESPONSE_BODY, { status: 503 });
const signInRequired = () => NextResponse.json({ error: "Sign-in required" }, { status: 401 });

export async function gatePlayer(
  request: Request,
  opts: { allowGuest: boolean; issueGuestKey: boolean },
): Promise<PlayerGate> {
  const [session, { mode }] = await Promise.all([auth(), getSiteMode()]);
  const staff = checkModerationAccess(session).kind === "allowed";

  if (mode === "closed" && !staff) return { ok: false, response: closed() };

  const userId = session?.user?.id;
  if (userId) {
    return {
      ok: true,
      owner: { userId, guestKeyHash: null },
      rateKey: userId,
      guest: false,
      newGuestKey: null,
    };
  }

  if (mode !== "open" || !opts.allowGuest) return { ok: false, response: signInRequired() };

  const existing = readGuestKey(request);
  const key = existing ?? (opts.issueGuestKey ? newGuestKey() : null);
  if (key === null) return { ok: false, response: signInRequired() };

  return {
    ok: true,
    owner: { userId: null, guestKeyHash: hashGuestKey(key) },
    rateKey: clientIp(request),
    guest: true,
    newGuestKey: existing === null ? key : null,
  };
}

/**
 * For endpoints that are never open to guests (report): closed → 503 unless
 * staff, then the usual 401 without a session.
 */
export async function gateSignedIn(): Promise<
  { ok: true; userId: string } | { ok: false; response: NextResponse }
> {
  const [session, { mode }] = await Promise.all([auth(), getSiteMode()]);
  if (mode === "closed" && checkModerationAccess(session).kind !== "allowed") {
    return { ok: false, response: closed() };
  }
  const userId = session?.user?.id;
  if (!userId) return { ok: false, response: signInRequired() };
  return { ok: true, userId };
}
