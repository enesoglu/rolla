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
import { denyUnlessModerator } from "./deny-unless-moderator";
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
