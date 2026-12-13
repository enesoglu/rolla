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
  it("25 harfin hepsi varsa hazır, tekrarlar sorun değil", () => {
    expect(isEnglishPoolReady([...ENGLISH_ALPHABET, "a", "b"])).toBe(true);
  });

  it("tek harf eksikse hazır değil; boş havuz da değil", () => {
    expect(isEnglishPoolReady(ENGLISH_ALPHABET.slice(1))).toBe(false);
    expect(isEnglishPoolReady([])).toBe(false);
  });

  it("x gerekmez, ama Türkçe harfler İngilizce havuzu tamamlamaz", () => {
    expect(ENGLISH_ALPHABET).not.toContain("x");
    expect(isEnglishPoolReady(["ç", "ğ", "ö", "ş", "ü", "ı"])).toBe(false);
  });
});

describe("ana sayfa oyna düğmeleri", () => {
  it("havuz tamamsa 'Türkçe oyna' ve altında 'Play in English'", () => {
    expect(playLinks(true)).toEqual([
      { href: "/play", text: "Türkçe oyna", lang: undefined },
      { href: "/play?dil=en", text: "Play in English", lang: "en" },
    ]);
  });

  it("havuz eksikse tek 'Oyna' düğmesi", () => {
    expect(playLinks(false)).toEqual([{ href: "/play", text: "Oyna", lang: undefined }]);
    const tree = HomeScreen(homeScreenPropsForSession(member, signOut));
    expect(textOf(tree)).not.toContain("Play in English");
  });
});
