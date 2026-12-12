import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf } from "../tests/support/element-tree";
import { Wordmark } from "./wordmark";

describe("Wordmark", () => {
  it("ekran okuyucu için 'rolla' adlı tek bir h1 ve ondan gizli R O L L A plakaları çizer", () => {
    const tree = Wordmark();

    expect(tree.type).toBe("h1");
    expect(tree.props["aria-label"]).toBe("rolla");

    const plates = findAll(tree, (el) => el.props["data-state"] !== undefined);
    expect(plates).toHaveLength(5);
    expect(plates.map((p) => textOf(p))).toEqual(["R", "O", "L", "L", "A"]);
    expect(plates.map((p) => p.props["data-state"])).toEqual([
      "current",
      "idle",
      "idle",
      "idle",
      "idle",
    ]);

    for (const plate of plates) {
      expect(plate.type).toBe("span");
      expect(plate.props["aria-hidden"]).toBe("true");
      expect(plate.props.onClick).toBeUndefined();
    }
    expect(findAll(tree, byTag("button"))).toEqual([]);
  });

  it("ilk plaka (R) kobalt 'current' işaretini taşır, diğerleri idle kalır", () => {
    const tree = Wordmark();
    const plates = findAll(tree, (el) => el.props["data-state"] !== undefined);

    expect(String(plates[0].props.className)).toContain("plate--current");
    expect(findAll(plates[0], (el) => el.props["data-mark"] === "current")).toHaveLength(1);

    for (const idlePlate of plates.slice(1)) {
      expect(String(idlePlate.props.className)).toContain("plate--idle");
      expect(findAll(idlePlate, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
    }
  });
});

describe("app/icon.svg", () => {
  const svg = readFileSync(join(process.cwd(), "app", "icon.svg"), "utf-8");

  it("kobalt plaka üzerinde beyaz R harfini font kullanmadan path olarak çizer", () => {
    expect(svg).toContain("<svg");
    expect(svg.toLocaleLowerCase("tr-TR")).toContain("#1d3fa6");
    expect(svg.toLocaleLowerCase("tr-TR")).toContain("#fbfcfa");
    expect(svg).toContain("<path");
    expect(svg).not.toMatch(/<text\b/i);
    expect(svg).not.toMatch(/<tspan\b/i);
    expect(svg).not.toMatch(/font-family|@font-face/i);
  });
});
