// Imports auth.ts (mocked below), which reaches the database module: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { auth } from "../auth";
import { requireAdmin, requireModerator } from "./require-moderator";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

beforeEach(() => {
  authMock.mockReset();
});

describe("requireModerator", () => {
  it("answers 401 when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);

    const gate = await requireModerator();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(401);
    expect(await gate.response.json()).toEqual({ error: "sign-in required" });
  });

  it("answers 403 for the user role", async () => {
    signedInAs("user");

    const gate = await requireModerator();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(403);
    expect(await gate.response.json()).toEqual({ error: "moderator role required" });
  });

  it("answers 403 for a role it does not know", async () => {
    signedInAs("superuser");

    const gate = await requireModerator();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(403);
  });

  it("lets a moderator through with their id", async () => {
    signedInAs("moderator");

    expect(await requireModerator()).toEqual({ ok: true, userId: "u1", role: "moderator" });
  });

  it("lets an admin through with their id", async () => {
    signedInAs("admin");

    expect(await requireModerator()).toEqual({ ok: true, userId: "u1", role: "admin" });
  });
});

describe("requireAdmin", () => {
  it("answers 401 when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);

    const gate = await requireAdmin();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(401);
    expect(await gate.response.json()).toEqual({ error: "sign-in required" });
  });

  it("answers 403 for the user role", async () => {
    signedInAs("user");

    const gate = await requireAdmin();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(403);
    expect(await gate.response.json()).toEqual({ error: "admin role required" });
  });

  it("answers 403 for a moderator", async () => {
    signedInAs("moderator");

    const gate = await requireAdmin();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(403);
    expect(await gate.response.json()).toEqual({ error: "admin role required" });
  });

  it("answers 403 for an unknown role", async () => {
    signedInAs("superuser");

    const gate = await requireAdmin();

    expect(gate.ok).toBe(false);
    if (gate.ok) return;
    expect(gate.response.status).toBe(403);
  });

  it("lets an admin through with their id", async () => {
    signedInAs("admin");

    expect(await requireAdmin()).toEqual({ ok: true, userId: "u1", role: "admin" });
  });
});
