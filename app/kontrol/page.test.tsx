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
import KontrolClient from "./kontrol-client";
import KontrolPage from "./page";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => authMock.mockReset());

describe("/kontrol page", () => {
  it("giriş yapmamış ziyaretçiyi /giris'e yollar, istemciyi hiç çizmez", async () => {
    authMock.mockResolvedValue(null);

    await expect(KontrolPage()).rejects.toThrow("NEXT_REDIRECT:/giris");
  });

  it("sözlük kontrolü moderasyona özel: normal üyeyi ana sayfaya yollar", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", role: "user" } });

    await expect(KontrolPage()).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it.each(["moderator", "admin"])("%s için kontrol istemcisini çizer", async (role) => {
    authMock.mockResolvedValue({ user: { id: "u1", role } });

    const page = await KontrolPage();

    expect(page.type).toBe(KontrolClient);
  });
});
