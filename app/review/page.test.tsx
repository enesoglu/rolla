// Imports the page, whose real auth module reaches the database: the guard must
// come first (see tests/db-test-guard.test.ts).
import "../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import { auth } from "../../auth";
import ReviewClient from "./review-client";
import ReviewPage from "./page";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => authMock.mockReset());

describe("/review page", () => {
  it("redirects an unauthenticated visitor to /login without rendering the client", async () => {
    authMock.mockResolvedValue(null);

    await expect(ReviewPage()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("restricts clue review to moderators: redirects regular members home", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", role: "user" } });

    await expect(ReviewPage()).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it.each(["moderator", "admin"])("renders ReviewClient for %s", async (role) => {
    authMock.mockResolvedValue({ user: { id: "u1", role } });

    const page = await ReviewPage();

    expect(page.type).toBe(ReviewClient);
  });
});
