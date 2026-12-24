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
  it("shows sign-in link and hides play when signed out and site mode is login", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: false });
    const text = textOf(tree);

    const h1s = findAll(tree, byTag("h1"), { expand: true });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].props["aria-label"]).toBe("rolla");

    expect(text).toContain("26 harf, 5 dakika");
    expect(text).toContain("Oynamak için Google hesabınla giriş yap.");

    const signInLinks = findAll(tree, (el) => el.props.href === "/login", { expand: true });
    expect(signInLinks).toHaveLength(1);
    expect(textOf(signInLinks[0])).toBe("Giriş yap");

    expect(findAll(tree, (el) => el.props.href === "/play", { expand: true })).toEqual([]);
    expect(findAll(tree, (el) => el.props.href === "/moderation", { expand: true })).toEqual([]);
    expect(findAll(tree, (el) => el.props.href === "/review", { expand: true })).toEqual([]);
    expect(findAll(tree, buttonLabelled("Çıkış yap"), { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("shows 'Oyna' and secondary sign-in link to guests when signed out and site mode is open", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: true });
    const text = textOf(tree);

    expect(text).toContain(
      "Her harf için bir tanım. Bildiğini yaz, bilmediğini pas geç, süre bitmeden geri dön.",
    );
    const playLinks = findAll(tree, (el) => el.props.href === "/play", { expand: true });
    expect(playLinks).toHaveLength(1);
    expect(textOf(playLinks[0])).toBe("Oyna");
    const signInLinks = findAll(tree, (el) => el.props.href === "/login", { expand: true });
    expect(signInLinks).toHaveLength(1);
    expect(textOf(signInLinks[0])).toBe("Google ile giriş yap");
    expect(text.indexOf("Oyna")).toBeLessThan(text.indexOf("Google ile giriş yap"));
    expect(findAll(tree, (el) => el.props.href === "/review", { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("shows 'Oyna' and 'Çıkış yap' for signed-in regular player, and hides 'Moderasyon'", () => {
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

    expect(findAll(tree, (el) => el.props.href === "/moderation", { expand: true })).toEqual([]);

    const signOutButtons = findAll(tree, buttonLabelled("Çıkış yap"), { expand: true });
    expect(signOutButtons).toHaveLength(1);
    const forms = findAll(tree, byTag("form"), { expand: true });
    expect(forms).toHaveLength(1);
    expect(forms[0].props.action).toBe(signOutAction);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("restricts clue review to moderators: hides 'Soruları kontrol et' for regular members", () => {
    const tree = HomeScreen({
      signedIn: true,
      canModerate: false,
      signOutAction: vi.fn(async () => {}),
    });

    expect(findAll(tree, (el) => el.props.href === "/review", { expand: true })).toEqual([]);
  });

  it("hides 'Soruları kontrol et' for signed-out visitors", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: true });

    expect(findAll(tree, (el) => el.props.href === "/review", { expand: true })).toEqual([]);
  });

  it("also shows 'Moderasyon' link in the footer for moderator/admin", () => {
    const tree = HomeScreen({
      signedIn: true,
      canModerate: true,
      signOutAction: vi.fn(async () => {}),
    });

    const modLinks = findAll(tree, (el) => el.props.href === "/moderation", { expand: true });
    expect(modLinks).toHaveLength(1);
    expect(textOf(modLinks[0])).toBe("Moderasyon");
    // Clue review is restricted to moderators/admins.
    const controlLinks = findAll(tree, (el) => el.props.href === "/review", { expand: true });
    expect(controlLinks).toHaveLength(1);
    expect(textOf(controlLinks[0])).toBe("Soruları kontrol et");
    expect(findAll(tree, buttonLabelled("Çıkış yap"), { expand: true })).toHaveLength(1);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("renders English home copy and preserves ?lang=en on play, login, and header links", () => {
    const tree = HomeScreen({ signedIn: false, guestCanPlay: true, locale: "en" });
    const text = textOf(tree);

    expect(tree.props.lang).toBe("en");
    expect(text).toContain("25 letters, 5 minutes");
    expect(text).toContain("Play");
    expect(text).toContain("Sign in with Google");
    expect(text).toContain("Privacy policy");
    expect(findAll(tree, (el) => el.props.href === "/play?lang=en", { expand: true })).toHaveLength(1);
    expect(findAll(tree, (el) => el.props.href === "/login?lang=en", { expand: true })).toHaveLength(1);
    expect(findAll(tree, (el) => el.props.href === "/?lang=en", { expand: true })).toHaveLength(1);
    expect(belowTouchFloor(tree)).toEqual([]);

    const loginOnly = HomeScreen({ signedIn: false, guestCanPlay: false, locale: "en" });
    expect(findAll(loginOnly, (el) => el.props.href === "/login?lang=en", { expand: true })).toHaveLength(1);
  });
});

describe("homeScreenPropsForSession — session and moderation access", () => {
  const signOutAction = vi.fn(async () => {});

  it("produces signedIn=false when there is no session", () => {
    expect(homeScreenPropsForSession(null, signOutAction)).toEqual({ signedIn: false, guestCanPlay: false });
    expect(homeScreenPropsForSession({}, signOutAction)).toEqual({ signedIn: false, guestCanPlay: false });
    expect(homeScreenPropsForSession(null, signOutAction, false, true)).toEqual({
      signedIn: false,
      guestCanPlay: true,
    });
  });

  it("never leaks the e-mail address to the screen and enables 'Moderasyon' only when checkModerationAccess allows", () => {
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
    // Since the tree contains Link, JSON.stringify hits circular references;
    // search plain text (textOf) and every element's prop values instead.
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
