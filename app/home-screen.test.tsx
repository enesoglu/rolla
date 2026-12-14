import { describe, expect, it, vi } from "vitest";

import {
  buttonLabelled,
  byTag,
  findAll,
  textOf,
  type TreeElement,
} from "../tests/support/element-tree";
import { HomeScreen, homeScreenPropsForSession } from "./home-screen";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

function isInteractive(el: TreeElement): boolean {
  if (el.props.type === "hidden") return false;
  return (
    ["button", "input", "textarea", "select", "a", "summary"].includes(String(el.type)) ||
    typeof el.props.href === "string" ||
    typeof el.props.onClick === "function" ||
    el.props.tabIndex !== undefined
  );
}

function belowTouchFloor(tree: Parameters<typeof findAll>[0]): string[] {
  return findAll(tree, isInteractive, { expand: true })
    .filter((el) => {
      const classes = classesOf(el);
      return !(classes.includes("min-h-11") && classes.includes("min-w-11"));
    })
    .map((el) => `${String(el.type)}:${JSON.stringify(textOf(el).trim())}`);
}

describe("HomeScreen", () => {
  it("giriş yapılmamışken, site kapalı devreyse giriş bağlantısını gösterir, oyunu değil", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: false });
    const text = textOf(tree);

    const h1s = findAll(tree, byTag("h1"), { expand: true });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].props["aria-label"]).toBe("rolla");

    expect(text).toContain("26 harf, 5 dakika");
    expect(text).toContain("Oynamak için Google hesabınla giriş yap.");

    const signInLinks = findAll(tree, (el) => el.props.href === "/giris", { expand: true });
    expect(signInLinks).toHaveLength(1);
    expect(textOf(signInLinks[0])).toBe("Giriş yap");

    expect(findAll(tree, (el) => el.props.href === "/play", { expand: true })).toEqual([]);
    expect(findAll(tree, (el) => el.props.href === "/moderasyon", { expand: true })).toEqual([]);
    expect(findAll(tree, (el) => el.props.href === "/kontrol", { expand: true })).toEqual([]);
    expect(findAll(tree, buttonLabelled("Çıkış yap"), { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("giriş yapılmamışken, site açıksa misafire 'Oyna' ve ikincil giriş bağlantısı gösterir", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: true });
    const text = textOf(tree);

    expect(text).toContain(
      "Her harf için bir tanım. Bildiğini yaz, bilmediğini pas geç, süre bitmeden geri dön.",
    );
    const playLinks = findAll(tree, (el) => el.props.href === "/play", { expand: true });
    expect(playLinks).toHaveLength(1);
    expect(textOf(playLinks[0])).toBe("Oyna");
    const signInLinks = findAll(tree, (el) => el.props.href === "/giris", { expand: true });
    expect(signInLinks).toHaveLength(1);
    expect(textOf(signInLinks[0])).toBe("Google ile giriş yap");
    expect(text.indexOf("Oyna")).toBeLessThan(text.indexOf("Google ile giriş yap"));
    expect(findAll(tree, (el) => el.props.href === "/kontrol", { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("giriş yapmış normal oyuncuda 'Oyna' ve 'Çıkış yap' gösterir, 'Moderasyon' göstermez", () => {
    const signOutAction = vi.fn(async () => {});
    const tree = HomeScreen({ signedIn: true, canModerate: false, signOutAction });
    const text = textOf(tree);

    expect(text).toContain("26 harf, 5 dakika");
    expect(text).toContain(
      "Her harf için bir tanım. Bildiğini yaz, bilmediğini pas geç, süre bitmeden geri dön.",
    );

    const playLinks = findAll(tree, (el) => el.props.href === "/play", { expand: true });
    expect(playLinks).toHaveLength(1);
    expect(textOf(playLinks[0])).toBe("Oyna");

    expect(findAll(tree, (el) => el.props.href === "/moderasyon", { expand: true })).toEqual([]);

    const signOutButtons = findAll(tree, buttonLabelled("Çıkış yap"), { expand: true });
    expect(signOutButtons).toHaveLength(1);
    const forms = findAll(tree, byTag("form"), { expand: true });
    expect(forms).toHaveLength(1);
    expect(forms[0].props.action).toBe(signOutAction);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("sözlük kontrolü moderasyona özel: normal üyeye 'Soruları kontrol et' görünmez", () => {
    const tree = HomeScreen({
      signedIn: true,
      canModerate: false,
      signOutAction: vi.fn(async () => {}),
    });

    expect(findAll(tree, (el) => el.props.href === "/kontrol", { expand: true })).toEqual([]);
  });

  it("giriş yapmamış üyeye 'Soruları kontrol et' görünmez", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: true });

    expect(findAll(tree, (el) => el.props.href === "/kontrol", { expand: true })).toEqual([]);
  });

  it("moderatör/admin için alt satırda 'Moderasyon' bağlantısını da gösterir", () => {
    const tree = HomeScreen({
      signedIn: true,
      canModerate: true,
      signOutAction: vi.fn(async () => {}),
    });

    const modLinks = findAll(tree, (el) => el.props.href === "/moderasyon", { expand: true });
    expect(modLinks).toHaveLength(1);
    expect(textOf(modLinks[0])).toBe("Moderasyon");
    // Sözlük kontrolü moderasyona özel: kapı yalnız moderatör/adminde.
    const controlLinks = findAll(tree, (el) => el.props.href === "/kontrol", { expand: true });
    expect(controlLinks).toHaveLength(1);
    expect(textOf(controlLinks[0])).toBe("Soruları kontrol et");
    expect(findAll(tree, buttonLabelled("Çıkış yap"), { expand: true })).toHaveLength(1);
    expect(belowTouchFloor(tree)).toEqual([]);
  });
});

describe("homeScreenPropsForSession — oturum ve moderasyon erişimi", () => {
  const signOutAction = vi.fn(async () => {});

  it("oturum yokken signedIn=false üretir", () => {
    expect(homeScreenPropsForSession(null, signOutAction)).toEqual({ signedIn: false, guestCanPlay: false });
    expect(homeScreenPropsForSession({}, signOutAction)).toEqual({ signedIn: false, guestCanPlay: false });
    expect(homeScreenPropsForSession(null, signOutAction, false, true)).toEqual({
      signedIn: false,
      guestCanPlay: true,
    });
  });

  it("e-posta adresini ekrana taşımaz ve yalnızca checkModerationAccess izin verdiğinde 'Moderasyon' açar", () => {
    const userProps = homeScreenPropsForSession(
      { user: { id: "u-1", role: "user" } } as {
        user: { id: string; role: string; email?: string };
      },
      signOutAction,
    );
    expect(userProps).toEqual({ signedIn: true, canModerate: false, signOutAction });

    const withEmail = {
      user: { id: "u-1", role: "user", email: "gizli@ornek.tr" },
    };
    const userTree = HomeScreen(homeScreenPropsForSession(withEmail, signOutAction));
    // Ağaç Link içerdiği için JSON.stringify döngüsel yapıda tıkanır; adres
    // düz metinde (textOf) ve her element'in prop değerlerinde aranır.
    expect(textOf(userTree)).not.toContain("gizli@ornek.tr");
    const addressInProps = findAll(
      userTree,
      (el) =>
        Object.values(el.props).some(
          (v) => typeof v === "string" && v.includes("gizli@ornek.tr"),
        ),
    );
    expect(addressInProps).toEqual([]);

    for (const role of ["moderator", "admin"] as const) {
      const modProps = homeScreenPropsForSession(
        { user: { id: "u-2", role } },
        signOutAction,
      );
      expect(modProps, role).toEqual({ signedIn: true, canModerate: true, signOutAction });
    }
  });
});
