import "../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: cookieGet, set: cookieSet }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`); },
}));
vi.mock("../../auth", () => ({ signIn: vi.fn() }));
vi.mock("../../lib/dev-login", () => ({ isDevLoginEnabled: () => false }));
vi.mock("../../lib/viewer", () => ({
  getViewer: async () => ({ session: null, mode: { mode: "open" } }),
}));

import { signIn } from "../../auth";
import SignInPage from "./page";

const cookieGet = vi.fn();
const cookieSet = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  cookieGet.mockReset();
});

describe("Google sign-in locale", () => {
  it("remembers the English action locale and adds it to Auth.js error returns", async () => {
    const page = await SignInPage({ searchParams: Promise.resolve({ lang: "en" }) });
    await page.props.googleSignInAction();

    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/play?lang=en" }, undefined);
    expect(cookieSet).toHaveBeenCalledWith("rolla-sign-in-locale", "en",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/login" }));
    cookieGet.mockReturnValue({ value: "en" });

    await expect(SignInPage({ searchParams: Promise.resolve({ error: "AccessDenied" }) }))
      .rejects.toThrow("redirect:/login?error=AccessDenied&lang=en");

    const retry = await SignInPage({
      searchParams: Promise.resolve({ error: "AccessDenied", lang: "en" }),
    });
    expect(retry.props.locale).toBe("en");
    await retry.props.googleSignInAction();
    expect(signIn).toHaveBeenLastCalledWith("google", { redirectTo: "/play?lang=en" },
      { prompt: "select_account" });
  });

  it("ignores unrecognized cookie values and keeps the Turkish retry route", async () => {
    cookieGet.mockReturnValue({ value: "https://example.test" });
    const page = await SignInPage({ searchParams: Promise.resolve({ error: "AccessDenied" }) });
    expect(page.props.locale).toBeUndefined();
    await page.props.googleSignInAction();
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/play" }, { prompt: "select_account" });
  });
});
