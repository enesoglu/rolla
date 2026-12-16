import { describe, expect, it, vi } from "vitest";

import { ENGLISH_ALPHABET } from "../lib/alphabet";
import { findAll, textOf } from "../tests/support/element-tree";
import { HomeScreen, homeScreenPropsForSession, isEnglishPoolReady } from "./home-screen";

const signOut = vi.fn(async () => {});
const member = { user: { id: "u-1", role: "user" } };

function playLinks(englishReady: boolean) {
  const tree = HomeScreen(homeScreenPropsForSession(member, signOut, englishReady));
  return findAll(tree, (el) => typeof el.props.href === "string")
    .filter((el) => String(el.props.href).startsWith("/play"))
    .map((el) => ({ href: String(el.props.href), text: textOf(el), lang: el.props.lang }));
}

describe("isEnglishPoolReady", () => {
  it("is ready when all 25 letters are present; duplicates are fine", () => {
    expect(isEnglishPoolReady([...ENGLISH_ALPHABET, "a", "b"])).toBe(true);
  });

  it("is not ready if any letter is missing or pool is empty", () => {
    expect(isEnglishPoolReady(ENGLISH_ALPHABET.slice(1))).toBe(false);
    expect(isEnglishPoolReady([])).toBe(false);
  });

  it("does not require x, and Turkish letters do not complete the English pool", () => {
    expect(ENGLISH_ALPHABET).not.toContain("x");
    expect(isEnglishPoolReady(["ç", "ğ", "ö", "ş", "ü", "ı"])).toBe(false);
  });
});

describe("home page play buttons", () => {
  it("shows 'Türkçe oyna' and 'Play in English' below it when the English pool is ready", () => {
    expect(playLinks(true)).toEqual([
      { href: "/play", text: "Türkçe oyna", lang: undefined },
      { href: "/play?lang=en", text: "Play in English", lang: "en" },
    ]);
  });

  it("shows a single 'Oyna' button when the English pool is incomplete", () => {
    expect(playLinks(false)).toEqual([{ href: "/play", text: "Oyna", lang: undefined }]);
    const tree = HomeScreen(homeScreenPropsForSession(member, signOut));
    expect(textOf(tree)).not.toContain("Play in English");
  });
});
