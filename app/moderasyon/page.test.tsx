// Imports auth.ts (mocked below), which reaches the database module: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import { auth } from "../../auth";
import { textOf } from "../../tests/support/element-tree";
import { NoAccess } from "./no-access";
import ModerasyonPage from "./page";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

beforeEach(() => {
  authMock.mockReset();
});

describe("/moderasyon page", () => {
  it("rejects the user role with the no-access screen instead of the panel", async () => {
    signedInAs("user");

    const page = await ModerasyonPage();

    expect(page.type).toBe(NoAccess);
    expect(textOf(page)).not.toContain("Moderasyon");
  });

  it("sends a visitor who is not signed in to /giris", async () => {
    authMock.mockResolvedValue(null);

    await expect(ModerasyonPage()).rejects.toThrow("NEXT_REDIRECT:/giris");
  });

  it("renders the panel for a moderator", async () => {
    signedInAs("moderator");

    const page = await ModerasyonPage();

    expect(page.type).not.toBe(NoAccess);
    expect(textOf(page)).toContain("Moderasyon");
  });

  it("renders the panel for an admin", async () => {
    signedInAs("admin");

    const page = await ModerasyonPage();

    expect(page.type).not.toBe(NoAccess);
    expect(textOf(page)).toContain("Moderasyon");
  });
});
