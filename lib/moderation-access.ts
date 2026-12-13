/**
 * Who may use the moderation panel — the single source of the rule.
 *
 * Pure on purpose: pages and every action endpoint reduce their session to one
 * of three outcomes with this function, so the rule cannot drift between the
 * page and the endpoints. Hiding a link protects nothing; this check has to run
 * on the server, in each page and in each endpoint separately.
 *
 * `session.user.role` comes from the users row on every request (database
 * session strategy, see auth.ts), so a demotion takes effect immediately.
 */

/** The part of an Auth.js session this rule looks at. */
export type SessionLike =
  | { user?: { id?: string | null; role?: string | null } | null }
  | null
  | undefined;

export const MODERATION_ROLES = ["moderator", "admin"] as const;

export type ModerationRole = (typeof MODERATION_ROLES)[number];

export type ModerationAccess =
  | { kind: "allowed"; userId: string; role: ModerationRole }
  /** Nobody is signed in. */
  | { kind: "unauthenticated" }
  /** Signed in, but the role is not enough. */
  | { kind: "forbidden" };

function isModerationRole(role: unknown): role is ModerationRole {
  return MODERATION_ROLES.includes(role as ModerationRole);
}

export function checkModerationAccess(session: SessionLike): ModerationAccess {
  const user = session?.user;
  if (!user?.id) return { kind: "unauthenticated" };

  // Anything that is not explicitly allowed is denied, including roles this
  // code has never heard of.
  if (!isModerationRole(user.role)) return { kind: "forbidden" };

  return { kind: "allowed", userId: user.id, role: user.role };
}

export type AdminAccess =
  | { kind: "allowed"; userId: string; role: "admin" }
  /** Nobody is signed in. */
  | { kind: "unauthenticated" }
  /** Signed in, but not an admin (includes plain members and moderators). */
  | { kind: "forbidden" };

export function checkAdminAccess(session: SessionLike): AdminAccess {
  const user = session?.user;
  if (!user?.id) return { kind: "unauthenticated" };

  if (user.role !== "admin") return { kind: "forbidden" };

  return { kind: "allowed", userId: user.id, role: "admin" };
}
