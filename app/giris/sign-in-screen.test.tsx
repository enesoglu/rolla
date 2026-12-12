import { describe, expect, it, vi } from "vitest";

import {
  buttonLabelled,
  byTag,
  findAll,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import { buildSignInScreenProps, SignInScreen } from "./sign-in-screen";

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

describe("SignInScreen", () => {
  it("normal giriş ekranında wordmark, '26 harf, 5 dakika', davet metni ve Google butonunu gösterir", () => {
    const googleSignInAction = vi.fn(async () => {});
    const tree = SignInScreen({ notInvited: false, googleSignInAction });
    const text = textOf(tree);

    const [h1] = findAll(tree, byTag("h1"), { expand: true });
    expect(h1.props["aria-label"]).toBe("rolla");
    expect(text).toContain("26 harf, 5 dakika");
    expect(text).toContain("rolla şimdilik davetlilere açık. Davet edilen hesabınla giriş yap.");

    const googleButtons = findAll(tree, buttonLabelled("Google ile giriş yap"), { expand: true });
    expect(googleButtons).toHaveLength(1);
    expect(
      findAll(tree, buttonLabelled("Yerel geliştirici girişi (yalnızca localhost)"), {
        expand: true,
      }),
    ).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("davetli olmayan hesapta 'Bu hesap davetli değil' metnini ve 'Başka hesapla giriş yap' butonunu gösterir", () => {
    const tree = SignInScreen({
      notInvited: true,
      googleSignInAction: vi.fn(async () => {}),
    });
    const text = textOf(tree);

    expect(text).toContain("Bu hesap davetli değil");
    expect(text).toContain(
      "Davetin başka bir Google hesabına gelmiş olabilir. O hesapla yeniden dene.",
    );
    expect(
      findAll(tree, buttonLabelled("Başka hesapla giriş yap"), { expand: true }),
    ).toHaveLength(1);
    expect(findAll(tree, buttonLabelled("Google ile giriş yap"), { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("yerel geliştirici girişi açıkken ayrı formda ve gerçek butondan belirgin biçimde ayrı çizilir", () => {
    const googleSignInAction = vi.fn(async () => {});
    const devSignInAction = vi.fn(async () => {});
    const tree = SignInScreen({
      notInvited: false,
      googleSignInAction,
      devSignInAction,
    });

    const forms = findAll(tree, byTag("form"), { expand: true });
    expect(forms).toHaveLength(2);
    expect(forms[0].props.action).toBe(googleSignInAction);
    expect(forms[1].props.action).toBe(devSignInAction);

    const [googleButton] = findAll(tree, buttonLabelled("Google ile giriş yap"), { expand: true });
    const [devButton] = findAll(
      tree,
      buttonLabelled("Yerel geliştirici girişi (yalnızca localhost)"),
      { expand: true },
    );
    expect(classesOf(googleButton)).toContain("bg-cobalt");
    expect(classesOf(devButton)).toContain("border-dashed");
    expect(classesOf(devButton)).not.toContain("bg-cobalt");
    expect(belowTouchFloor(tree)).toEqual([]);
  });
});

describe("buildSignInScreenProps", () => {
  const signInWithGoogle = vi.fn(async () => {});
  const signInWithAnotherAccount = vi.fn(async () => {});
  const signInAsDeveloper = vi.fn(async () => {});

  it("AccessDenied hatasını davetli değil ekranına ve hesap seçtiren aksiyona eşler", () => {
    const denied = buildSignInScreenProps({
      error: "AccessDenied",
      devLoginEnabled: false,
      signInWithGoogle,
      signInWithAnotherAccount,
      signInAsDeveloper,
    });
    expect(denied).toEqual({
      notInvited: true,
      googleSignInAction: signInWithAnotherAccount,
      devSignInAction: null,
    });

    const normal = buildSignInScreenProps({
      error: undefined,
      devLoginEnabled: true,
      signInWithGoogle,
      signInWithAnotherAccount,
      signInAsDeveloper,
    });
    expect(normal).toEqual({
      notInvited: false,
      googleSignInAction: signInWithGoogle,
      devSignInAction: signInAsDeveloper,
    });
  });
});
