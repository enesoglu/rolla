import { describe, expect, it } from "vitest";

import { checkAdminAccess, checkModerationAccess, MODERATION_ROLES } from "./moderation-access";

const sessionWith = (role: string | null | undefined, id: string | null = "u1") => ({
  user: { id, role },
});

describe("checkModerationAccess", () => {
  it("lets a moderator through and reports who they are", () => {
    expect(checkModerationAccess(sessionWith("moderator"))).toEqual({
      kind: "allowed",
      userId: "u1",
      role: "moderator",
    });
  });

  it("lets an admin through", () => {
    expect(checkModerationAccess(sessionWith("admin"))).toEqual({
      kind: "allowed",
      userId: "u1",
      role: "admin",
    });
  });

  it("forbids the plain user role", () => {
    expect(checkModerationAccess(sessionWith("user"))).toEqual({ kind: "forbidden" });
  });

  it("forbids a missing or unknown role (deny by default)", () => {
    expect(checkModerationAccess(sessionWith(undefined))).toEqual({ kind: "forbidden" });
    expect(checkModerationAccess(sessionWith(null))).toEqual({ kind: "forbidden" });
    expect(checkModerationAccess(sessionWith("superuser"))).toEqual({ kind: "forbidden" });
    expect(checkModerationAccess(sessionWith("Moderator"))).toEqual({ kind: "forbidden" });
  });

  it("treats no session, no user or no user id as unauthenticated, whatever the role says", () => {
    expect(checkModerationAccess(null)).toEqual({ kind: "unauthenticated" });
    expect(checkModerationAccess(undefined)).toEqual({ kind: "unauthenticated" });
    expect(checkModerationAccess({})).toEqual({ kind: "unauthenticated" });
    expect(checkModerationAccess({ user: null })).toEqual({ kind: "unauthenticated" });
    expect(checkModerationAccess({ user: { role: "admin" } })).toEqual({
      kind: "unauthenticated",
    });
    expect(checkModerationAccess(sessionWith("admin", null))).toEqual({
      kind: "unauthenticated",
    });
    expect(checkModerationAccess(sessionWith("moderator", ""))).toEqual({
      kind: "unauthenticated",
    });
  });

  it("allows exactly the moderator and admin roles", () => {
    expect([...MODERATION_ROLES]).toEqual(["moderator", "admin"]);
  });
});

describe("checkAdminAccess", () => {
  it("lets an admin through and reports who they are", () => {
    expect(checkAdminAccess(sessionWith("admin"))).toEqual({
      kind: "allowed",
      userId: "u1",
      role: "admin",
    });
  });

  it("forbids both plain users and moderators", () => {
    expect(checkAdminAccess(sessionWith("user"))).toEqual({ kind: "forbidden" });
    expect(checkAdminAccess(sessionWith("moderator"))).toEqual({ kind: "forbidden" });
  });

  it("forbids a missing or unknown role (deny by default)", () => {
    expect(checkAdminAccess(sessionWith(undefined))).toEqual({ kind: "forbidden" });
    expect(checkAdminAccess(sessionWith(null))).toEqual({ kind: "forbidden" });
    expect(checkAdminAccess(sessionWith("superuser"))).toEqual({ kind: "forbidden" });
    expect(checkAdminAccess(sessionWith("Admin"))).toEqual({ kind: "forbidden" });
  });

  it("treats no session, no user or no user id as unauthenticated, whatever the role says", () => {
    expect(checkAdminAccess(null)).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess(undefined)).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess({})).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess({ user: null })).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess({ user: { role: "admin" } })).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess(sessionWith("admin", null))).toEqual({ kind: "unauthenticated" });
    expect(checkAdminAccess(sessionWith("admin", ""))).toEqual({ kind: "unauthenticated" });
  });
});
