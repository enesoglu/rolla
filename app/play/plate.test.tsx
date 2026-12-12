import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { findAll, findOne, handler, textOf } from "../../tests/support/element-tree";
import {
  EmptyPlate,
  Plate,
  ringStatusToPlateState,
  StaticPlate,
  type PlateState,
} from "./plate";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("Plate — altı durum, işaretler ve Türkçe ekran okuyucu etiketleri", () => {
  const ALL_STATES: PlateState[] = [
    "idle",
    "current",
    "correct",
    "wrong",
    "passed",
    "not-in-game",
  ];

  it("her durumda 44×44 tabanını, ve durum sınıfını taşır", () => {
    for (const state of ALL_STATES) {
      const button = Plate({ letter: "a", state, onSelect: vi.fn() });
      expect(classesOf(button), state).toEqual(
        expect.arrayContaining([
          "plate",
          `plate--${state}`,
          "min-h-11",
          "min-w-11",
        ]),
      );
    }
  });

  it("renk dışında her durumun kendine özgü işareti vardır", () => {
    const markOf = (state: PlateState) => {
      const button = Plate({ letter: "k", state, onSelect: vi.fn() });
      const marks = findAll(button, (el) => el.props["data-mark"] !== undefined);
      expect(marks, state).toHaveLength(1);
      return { button, mark: marks[0] };
    };

    expect(markOf("correct").mark.props["data-mark"]).toBe("tick");
    expect(markOf("passed").mark.props["data-mark"]).toBe("hollow-dot");
    expect(markOf("current").mark.props["data-mark"]).toBe("current");

    // Yanlış durumunda çapraz çizgi harfin ARKASINDA (z-0 vs z-10) durur.
    const wrong = markOf("wrong");
    expect(wrong.mark.props["data-mark"]).toBe("diagonal");
    expect(classesOf(wrong.mark)).toContain("z-0");
    const letterSpan = findOne(wrong.button, (el) => el.type === "span");
    expect(classesOf(letterSpan)).toContain("z-10");

    // Oyunda olmayan plaka kesikli çerçeveli ve devre dışıdır.
    const unused = Plate({ letter: "k", state: "not-in-game", onSelect: vi.fn() });
    expect(classesOf(unused)).toContain("plate--not-in-game");
    expect(unused.props.disabled).toBe(true);
  });

  it("ekran okuyucu harfi ve durumunu Türkçe duyar; görünür metin yalnızca Türkçe büyük harftir", () => {
    const cases: [string, PlateState, string, string][] = [
      ["i", "idle", "İ", "İ, bekliyor"],
      ["ç", "current", "Ç", "Ç, şu anki harf"],
      ["a", "correct", "A", "A, doğru"],
      ["b", "wrong", "B", "B, yanlış"],
      ["c", "passed", "C", "C, pas geçildi"],
      ["ş", "not-in-game", "Ş", "Ş, oyunda değil"],
    ];

    for (const [letter, state, visible, label] of cases) {
      const button = Plate({ letter, state, onSelect: vi.fn() });
      expect(textOf(button)).toBe(visible);
      expect(button.props["aria-label"]).toBe(label);
      expect(button.props["aria-current"]).toBe(state === "current");
      expect(button.props.disabled).toBe(state === "not-in-game");
    }
  });

  it("tıklanınca harfi onSelect'e iletir ve ringStatusToPlateState tüm durumları eşler", () => {
    const onSelect = vi.fn();
    const button = Plate({ letter: "ö", state: "idle", onSelect });

    handler(button, "onClick")();
    expect(onSelect).toHaveBeenCalledWith("ö");

    expect(ringStatusToPlateState("idle")).toBe("idle");
    expect(ringStatusToPlateState("active")).toBe("current");
    expect(ringStatusToPlateState("correct")).toBe("correct");
    expect(ringStatusToPlateState("wrong")).toBe("wrong");
    expect(ringStatusToPlateState("passed")).toBe("passed");
    expect(ringStatusToPlateState(undefined)).toBe("not-in-game");
  });

  it("EmptyPlate dekoratiftir: aria-hidden taşır ve etkileşimli değildir", () => {
    const empty = EmptyPlate({});
    expect(empty.type).toBe("div");
    expect(empty.props["aria-hidden"]).toBe("true");
    expect(empty.props.onClick).toBeUndefined();
    expect(textOf(empty)).toBe("");
  });
});

describe("StaticPlate", () => {
  it("Türkçe büyük harf kullanır ve durum işaretlerini (tick, diagonal, hollow-dot) çizer", () => {
    const correct = StaticPlate({ letter: "i", state: "correct", srOutcome: "doğru" });
    const wrong = StaticPlate({ letter: "ş", state: "wrong", srOutcome: "yanlış" });
    const passed = StaticPlate({ letter: "ğ", state: "passed", srOutcome: "pas geçildi" });
    const idle = StaticPlate({ letter: "ı", state: "idle", srOutcome: "yetişmedi" });

    expect(textOf(correct)).toBe("İ, doğru");
    expect(findOne(correct, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "tick",
    );
    expect(correct.props["aria-hidden"]).toBeUndefined();

    expect(textOf(wrong)).toBe("Ş, yanlış");
    expect(findOne(wrong, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "diagonal",
    );

    expect(textOf(passed)).toBe("Ğ, pas geçildi");
    expect(findOne(passed, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "hollow-dot",
    );

    expect(textOf(idle)).toBe("I, yetişmedi");
    expect(findAll(idle, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
  });

  it("srOutcome verilmediğinde plaka ekran okuyucudan gizli ve buton değildir", () => {
    const decorative = StaticPlate({ letter: "r", state: "current" });

    expect(decorative.type).toBe("span");
    expect(decorative.props["aria-hidden"]).toBe("true");
    expect(decorative.props.onClick).toBeUndefined();
    expect(findOne(decorative, (el) => el.props["data-mark"] === "current")).toBeTruthy();
  });
});

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Alfa karışımı: `fg` rengi `bg` üzerinde `alpha` opaklığıyla boyanır (sRGB). */
function mixHex(fg: string, bg: string, alpha: number): string {
  const parse = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [fr, fgn, fbl] = parse(fg);
  const [br, bgn, bbl] = parse(bg);
  const mix = (a: number, b: number) => Math.round(a * alpha + b * (1 - alpha));
  return `#${[mix(fr, br), mix(fgn, bgn), mix(fbl, bbl)]
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;
}

describe("globals.css — renk token'ları, 4.5:1 kontrast ve hareket kuralları", () => {
  const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf-8");

  // Renkler globals.css'ten okunur: bir token değişirse testler onu ölçer.
  const block = (from: number) => css.slice(css.indexOf("{", from) + 1, css.indexOf("}", from));
  const declared = (text: string) =>
    Object.fromEntries([...text.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const light = declared(block(css.indexOf(":root {")));
  const dark = {
    ...light,
    ...declared(block(css.indexOf(":root {", css.indexOf("prefers-color-scheme: dark")))),
  };
  const resolve = (theme: Record<string, string>, name: string): string => {
    const value = theme[name];
    const ref = value?.match(/^var\(--color-([\w-]+)\)$/);
    return ref ? resolve(theme, ref[1]) : value;
  };

  // Şeritte scroll-snap varken tarayıcı, sıra değişince eski hizalı harfi takip
  // ediyor ve aktif harf ekranın dışında kalıyordu.
  it("klavye açıkken görünen şeritte scroll-snap kullanılmıyor", () => {
    expect(css).not.toMatch(/scroll-snap-(type|align)\s*:/);
  });

  it("tasarım paletini, mevcut semantik token adlarını, 160ms geçişi ve kısa ekran şeridini tanımlar", () => {
    for (const token of [
      "--color-wall: #dce5e6",
      "--color-enamel: #fbfcfa",
      "--color-ink: #13204d",
      "--color-cobalt: #1d3fa6",
      "--color-green: #17714a",
      "--color-red: #bf2430",
      "--color-yellow: #f4b81c",
      "--color-wall: #101a3a",
      "--color-panel: #1a2750",
      "--color-background:",
      "--color-foreground:",
      "--color-surface:",
      "--color-border:",
      "--color-accent:",
      "--color-accent-foreground:",
      "--color-success:",
      "--color-danger:",
      "--color-muted:",
      "prefers-color-scheme: dark",
      "prefers-reduced-motion: reduce",
      ".game-screen[data-compact]",
      "transition-duration: 160ms",
    ]) {
      expect(css).toContain(token);
    }
  });

  it("açık ve koyu temadaki tüm metin/zemin çiftleri en az 4.5:1 kontrast sağlar", () => {
    const onPage = ["foreground", "muted", "accent", "success", "danger", "warning"];
    const pairs: [string, string][] = [
      ["ink", "enamel"],
      ["enamel", "cobalt"],
      ["enamel", "green"],
      ["enamel", "red"],
      ["ink", "yellow"],
      ["accent-foreground", "accent"],
      ...onPage.flatMap((fg): [string, string][] => [[fg, "background"], [fg, "surface"]]),
    ];

    for (const [themeName, theme] of [["açık", light], ["koyu", dark]] as const) {
      for (const [fg, bg] of pairs) {
        const ratio = contrastRatio(resolve(theme, fg), resolve(theme, bg));
        expect(ratio, `${themeName} tema: ${fg} / ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      // Çerçeve metin değildir: 3:1 yeter.
      expect(contrastRatio(resolve(theme, "border"), resolve(theme, "background"))).toBeGreaterThanOrEqual(3);
    }
  });

  it("yanlış plakasının çapraz çizgisi kırmızı üzerinde en az 3:1 taşır; harf okunur kalır", () => {
    // Plaka renkleri temaya göre değişmez (bkz. globals.css): tek ölçüm iki
    // temayı da kapsar; yine de iki temayı da açıkça doğrularız.
    expect(resolve(dark, "red")).toBe(resolve(light, "red"));
    expect(resolve(dark, "enamel")).toBe(resolve(light, "enamel"));

    const wrong = Plate({ letter: "k", state: "wrong", onSelect: vi.fn() });
    const diagonal = findOne(wrong, (el) => el.type === "line");
    const alpha = Number(diagonal.props.strokeOpacity);

    const red = resolve(light, "red");
    const enamel = resolve(light, "enamel");
    const effective = mixHex(enamel, red, alpha);

    // İşaret yalnız renkten okunmasın: çizgi zemininden ayrışsın.
    expect(alpha, "çizgi opaklığı tanımlı").toBeGreaterThan(0);
    expect(contrastRatio(effective, red), `${effective} vs ${red}`).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(enamel, red)).toBeGreaterThanOrEqual(4.5);
    // Harf ile çizgi aynı renkte: kesişimde harfi ayıran, çevresindeki kırmızı
    // boşluktur. Kural CSS'te, sınıfı harfin kendisinde olmalı.
    expect(css).toMatch(/\.plate--wrong > \.plate-letter \{[^}]*paint-order: stroke fill;[^}]*-webkit-text-stroke: 4px var\(--color-red\);/);
    const letter = findOne(wrong, (el) => el.type === "span");
    expect(letter.props.className).toContain("plate-letter");
  });
});
