// Imports the page, which reaches the database through its modules: guard first.
import "../../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("../../../lib/site-mode", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../lib/site-mode")>();
  return {
    ...real,
    getSiteMode: vi.fn(async () => ({
      mode: "closed", source: "db", changedAt: null, changedBy: null, reason: null,
    })),
  };
});

import { auth } from "../../../auth";
import { findAll } from "../../../tests/support/element-tree";
import SiteModePage from "./page";
import { SiteModeView } from "./site-mode-view";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
beforeEach(() => authMock.mockReset());

describe("/moderasyon/site", () => {
  it("still opens for an admin while the site is closed", async () => {
    authMock.mockResolvedValue({ user: { id: "a1", role: "admin" } });
    const page = await SiteModePage();
    const views = findAll(page, (el) => el.type === SiteModeView);
    expect(views).toHaveLength(1);
    expect((views[0].props as { state: { mode: string } }).state.mode).toBe("closed");
  });

  it("sends a signed-out visitor to sign-in", async () => {
    authMock.mockResolvedValue(null);
    await expect(SiteModePage()).rejects.toThrow("NEXT_REDIRECT:/giris");
  });

  it("does not show the switch to a moderator", async () => {
    authMock.mockResolvedValue({ user: { id: "m1", role: "moderator" } });
    const page = await SiteModePage();
    expect(findAll(page, (el) => el.type === SiteModeView)).toEqual([]);
  });
});
