// Imports auth.ts (mocked below), which reaches the database module: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({ auth: vi.fn() }));
// The real redirect() throws; a mock that returns would let the code run on.
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import { redirect } from "next/navigation";

import { auth } from "../../auth";
import {
  denyUnlessAdmin,
  denyUnlessModerator,
  gateModeratorPage,
} from "./deny-unless-moderator";
import { NoAccess } from "./no-access";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const redirectMock = vi.mocked(redirect);

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

beforeEach(() => {
  authMock.mockReset();
  redirectMock.mockClear();
});

describe("denyUnlessModerator", () => {
  it("redirects to /giris when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);

    await expect(denyUnlessModerator()).rejects.toThrow("NEXT_REDIRECT:/giris");
    expect(redirectMock).toHaveBeenCalledWith("/giris");
  });

  it("returns the no-access screen for the user role, without redirecting", async () => {
    signedInAs("user");

    const denied = await denyUnlessModerator();

    expect(denied?.type).toBe(NoAccess);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("lets a moderator and an admin go on", async () => {
    signedInAs("moderator");
    expect(await denyUnlessModerator()).toBeNull();

    signedInAs("admin");
    expect(await denyUnlessModerator()).toBeNull();

    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe("denyUnlessAdmin", () => {
  it("redirects to /giris when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);

    await expect(denyUnlessAdmin()).rejects.toThrow("NEXT_REDIRECT:/giris");
    expect(redirectMock).toHaveBeenCalledWith("/giris");
  });

  it("returns the no-access screen for both user and moderator roles, without redirecting", async () => {
    for (const role of ["user", "moderator"]) {
      signedInAs(role);

      const denied = await denyUnlessAdmin();

      expect(denied?.type, role).toBe(NoAccess);
      expect(redirectMock).not.toHaveBeenCalled();
    }
  });

  it("tells a moderator the page is for admins, and a plain member the ordinary no-access text", async () => {
    signedInAs("moderator");
    const forModerator = await denyUnlessAdmin();
    expect(forModerator?.props).toEqual({ adminOnly: true });

    signedInAs("user");
    const forMember = await denyUnlessAdmin();
    expect(forMember?.props).toEqual({ adminOnly: false });
  });

  it("lets an admin go on", async () => {
    signedInAs("admin");

    expect(await denyUnlessAdmin()).toBeNull();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe("gateModeratorPage", () => {
  it("returns the caller's role when allowed and NoAccess when forbidden", async () => {
    signedInAs("moderator");
    expect(await gateModeratorPage()).toEqual({
      allowed: true,
      userId: "u1",
      role: "moderator",
    });

    signedInAs("admin");
    expect(await gateModeratorPage()).toEqual({
      allowed: true,
      userId: "u1",
      role: "admin",
    });

    signedInAs("user");
    const denied = await gateModeratorPage();
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) {
      expect(denied.denied.type).toBe(NoAccess);
    }
  });
});
