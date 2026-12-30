import { describe, expect, it, vi } from "vitest";

import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import { LOOP_CAPACITY } from "./loop-layout";
import { LoadingScreen, PlayLiveRegion, StartErrorScreen } from "./start-screens";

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

describe("LoadingScreen", () => {
  it("renders the loop in game-screen position; plates are not buttons and are hidden from screen readers", () => {
    const tree = LoadingScreen();

    expect(tree.type).toBe("main");
    expect(classesOf(tree)).toContain("game-screen");

    const loop = findOne(tree, (el) => classesOf(el).includes("plate-loop"));
    expect(loop).toBeDefined();

    const plates = findAll(loop, (el) => classesOf(el).includes("plate"));
    expect(plates).toHaveLength(LOOP_CAPACITY);
    for (const plate of plates) {
      expect(plate.type).not.toBe("button");
      expect(plate.props["aria-hidden"]).toBe("true");
      expect(plate.props.onClick).toBeUndefined();
    }

    expect(findAll(loop, byTag("button"), { expand: true })).toEqual([]);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("uses the single-row strip layout on short screens: carries data-compact", () => {
    const tree = LoadingScreen({ compact: true });

    expect(tree.props["data-compact"]).toBe(true);
    expect(classesOf(tree)).toContain("game-screen");

    const full = LoadingScreen({ compact: false });
    expect(full.props["data-compact"]).toBeUndefined();
  });

  it("carries visual-only text and note: PlayLiveRegion announces, LoadingScreen is not a live region", () => {
    const tree = LoadingScreen();

    expect(textOf(tree)).toContain("Harfler diziliyor");
    expect(textOf(tree)).toContain("Süre, oyun sunucuda oluşturulunca başlar.");
    expect(findAll(tree, (el) => el.props.role === "status")).toEqual([]);
  });
});

describe("PlayLiveRegion", () => {
  it("stays mounted with role='status'; text becomes 'Harfler diziliyor' when loading starts", () => {
    const idle = PlayLiveRegion({ loading: false });
    const loading = PlayLiveRegion({ loading: true });

    for (const region of [idle, loading]) {
      expect(region.type).toBe("div");
      expect(region.props.role).toBe("status");
      expect(classesOf(region)).toContain("sr-only");
    }

    expect(textOf(idle)).toBe("");
    expect(textOf(loading)).toBe("Harfler diziliyor");
  });
});

describe("StartErrorScreen", () => {
  it("renders warning wordmark, error copy, 'Yeniden dene' button and 'Ana sayfa' link", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry });
    const text = textOf(tree);

    const [h1] = findAll(tree, byTag("h1"), { expand: true });
    expect(h1.props["aria-label"]).toBe("rolla");

    const plates = findAll(h1, (el) => el.props["data-state"] !== undefined, { expand: true });
    expect(plates.map((p) => p.props["data-state"])).toEqual([
      "passed",
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
    ]);

    expect(text).toContain("Oyun başlamadı");
    expect(text).toContain(
      "Bağlantını kontrol edip yeniden dene. Süren bir oyunun yoksa hiçbir şey kaybolmaz.",
    );

    const retryButtons = findAll(tree, buttonLabelled("Yeniden dene"), { expand: true });
    expect(retryButtons).toHaveLength(1);
    expect(retryButtons[0].props.type).toBe("button");
    expect(retryButtons[0].props["aria-disabled"]).toBe(false);
    expect(retryButtons[0].props.disabled).toBeUndefined();

    handler(retryButtons[0], "onClick")();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const homeLinks = findAll(
      tree,
      (el) => el.props.href === "/" && textOf(el).trim() === "Ana sayfa",
      { expand: true },
    );
    expect(homeLinks).toHaveLength(1);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("marks 'Yeniden dene' aria-disabled and ignores clicks while in flight", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry, busy: true });
    const [retryButton] = findAll(tree, buttonLabelled("Yeniden dene"), { expand: true });

    expect(retryButton.props["aria-disabled"]).toBe(true);
    expect(retryButton.props.disabled).toBeUndefined();

    handler(retryButton, "onClick")();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("states the wait time instead of generic copy when rate limited", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry, rateLimitSeconds: 17 });
    const text = textOf(tree);

    expect(text).toContain("Oyun başlamadı");
    expect(text).toContain("Çok hızlı gittin. 17 saniye sonra tekrar dene.");
    expect(text).not.toContain("Bağlantını kontrol edip yeniden dene.");
  });

  it("preserves ?lang=en on home and header links in English games", () => {
    const tree = StartErrorScreen({ onRetry: vi.fn(), locale: "en" });
    const links = findAll(tree, (el) => el.props.href === "/?lang=en", { expand: true });
    expect(links.length).toBeGreaterThanOrEqual(2);
  });
});
