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
  it("halkayı oyun ekranının konumunda çizer, plakalar buton değildir ve ekran okuyucudan gizlidir", () => {
    const tree = LoadingScreen();

    expect(tree.type).toBe("main");
    expect(classesOf(tree)).toContain("game-screen");

    const loop = findOne(tree, (el) => classesOf(el).includes("plate-loop"));
    expect(loop).toBeDefined();

    const plates = findAll(tree, (el) => classesOf(el).includes("plate"));
    expect(plates).toHaveLength(LOOP_CAPACITY);
    for (const plate of plates) {
      expect(plate.type).not.toBe("button");
      expect(plate.props["aria-hidden"]).toBe("true");
      expect(plate.props.onClick).toBeUndefined();
    }

    expect(findAll(tree, byTag("button"), { expand: true })).toEqual([]);
  });

  it("kısa ekranda oyunun tek satırlık şerit düzenini alır: data-compact taşır", () => {
    const tree = LoadingScreen({ compact: true });

    expect(tree.props["data-compact"]).toBe(true);
    expect(classesOf(tree)).toContain("game-screen");

    const full = LoadingScreen({ compact: false });
    expect(full.props["data-compact"]).toBeUndefined();
  });

  it("metni yalnızca GÖRÜNÜR taşır: duyuruyu PlayLiveRegion yapar, kendisi canlı bölge değildir", () => {
    const tree = LoadingScreen();

    expect(textOf(tree)).toContain("Harfler diziliyor");
    expect(findAll(tree, (el) => el.props.role === "status")).toEqual([]);
  });
});

describe("PlayLiveRegion", () => {
  it("role='status' ile sürekli durur; yükleme başlayınca metni 'Harfler diziliyor' olur", () => {
    const idle = PlayLiveRegion({ loading: false });
    const loading = PlayLiveRegion({ loading: true });

    for (const region of [idle, loading]) {
      expect(region.type).toBe("div");
      expect(region.props.role).toBe("status");
      expect(classesOf(region)).toContain("sr-only");
    }

    // Boşken hiçbir şey duyurmaz; yüklemede tek metin duyurulur.
    expect(textOf(idle)).toBe("");
    expect(textOf(loading)).toBe("Harfler diziliyor");
  });
});

describe("StartErrorScreen", () => {
  it("tasarım metnini, 'Yeniden dene' butonunu ve 'Ana sayfa' bağlantısını gösterir", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry });
    const text = textOf(tree);

    const [h1] = findAll(tree, byTag("h1"), { expand: true });
    expect(h1.props["aria-label"]).toBe("rolla");

    expect(text).toContain("Oyun başlamadı");
    expect(text).toContain("Bağlantını kontrol edip yeniden dene.");

    const retryButtons = findAll(tree, buttonLabelled("Yeniden dene"), { expand: true });
    expect(retryButtons).toHaveLength(1);
    expect(retryButtons[0].props.type).toBe("button");
    expect(retryButtons[0].props["aria-disabled"]).toBe(false);
    expect(retryButtons[0].props.disabled).toBeUndefined();

    handler(retryButtons[0], "onClick")();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const homeLinks = findAll(tree, (el) => el.props.href === "/", { expand: true });
    expect(homeLinks).toHaveLength(1);
    expect(textOf(homeLinks[0])).toBe("Ana sayfa");

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("istek uçarken 'Yeniden dene' aria-disabled olur ve tıklamayı yok sayar", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry, busy: true });
    const [retryButton] = findAll(tree, buttonLabelled("Yeniden dene"), { expand: true });

    expect(retryButton.props["aria-disabled"]).toBe(true);
    expect(retryButton.props.disabled).toBeUndefined();

    handler(retryButton, "onClick")();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("hız limitine takıldıysa beklenecek süreyi söyler, genel metni değil", () => {
    const onRetry = vi.fn();
    const tree = StartErrorScreen({ onRetry, rateLimitSeconds: 17 });
    const text = textOf(tree);

    expect(text).toContain("Oyun başlamadı");
    expect(text).toContain("Çok hızlı gittin. 17 saniye sonra tekrar dene.");
    expect(text).not.toContain("Bağlantını kontrol edip yeniden dene.");
  });
});
