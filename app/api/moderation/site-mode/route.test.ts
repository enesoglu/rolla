// Imports the route, whose site-mode module reaches the database: the guard comes first.
import "../../../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../auth", () => ({ auth: vi.fn() }));
// The live mode row is shared with other test files and the local app; the
// storage itself is covered by lib/site-mode.test.ts.
vi.mock("../../../../lib/site-mode", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../lib/site-mode")>();
  return { ...real, setSiteMode: vi.fn(async () => {}) };
});

import { auth } from "../../../../auth";
import { setSiteMode } from "../../../../lib/site-mode";
import { POST } from "./route";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/moderasyon/site-mode", { method: "POST", body: JSON.stringify(body) }));

let n = 0;
const adminId = () => `site-mode-admin-${++n}-${Date.now()}`;

beforeEach(() => {
  authMock.mockReset();
  vi.mocked(setSiteMode).mockClear();
});

describe("POST /api/moderasyon/site-mode", () => {
  it("401 without a session", async () => {
    authMock.mockResolvedValue(null);
    expect((await post({ mode: "open" })).status).toBe(401);
  });

  it("403 for a moderator", async () => {
    authMock.mockResolvedValue({ user: { id: adminId(), role: "moderator" } });
    expect((await post({ mode: "open" })).status).toBe(403);
    expect(setSiteMode).not.toHaveBeenCalled();
  });

  it("400 for an unknown mode", async () => {
    authMock.mockResolvedValue({ user: { id: adminId(), role: "admin" } });
    expect((await post({ mode: "x" })).status).toBe(400);
    expect(setSiteMode).not.toHaveBeenCalled();
  });

  it("stores the admin's choice with who and why", async () => {
    const id = adminId();
    authMock.mockResolvedValue({ user: { id, role: "admin" } });
    const response = await post({ mode: "closed" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ mode: "closed" });
    expect(setSiteMode).toHaveBeenCalledWith("closed", id, "Yönetici değiştirdi");
  });
});
