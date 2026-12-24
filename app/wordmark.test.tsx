import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf } from "../tests/support/element-tree";
import { Wordmark } from "./wordmark";

describe("Wordmark", () => {
  it("renders a single h1 named 'rolla' for screen readers with hidden R O L L A plates", () => {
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

  it("gives the first plate (R) the active 'current' mark while the rest stay idle by default", () => {
    const tree = Wordmark();
    const plates = findAll(tree, (el) => el.props["data-state"] !== undefined);

    expect(String(plates[0].props.className)).toContain("plate--current");
    expect(findAll(plates[0], (el) => el.props["data-mark"] === "current")).toHaveLength(1);

    for (const idlePlate of plates.slice(1)) {
      expect(String(idlePlate.props.className)).toContain("plate--idle");
      expect(findAll(idlePlate, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
    }
  });

  it("supports idle (home loop), muted (maintenance) and warning (start error) variants", () => {
    const statesOf = (variant: "idle" | "muted" | "warning") =>
      findAll(Wordmark({ variant }), (el) => el.props["data-state"] !== undefined).map(
        (p) => p.props["data-state"],
      );

    expect(statesOf("idle")).toEqual(["idle", "idle", "idle", "idle", "idle"]);
    expect(statesOf("muted")).toEqual([
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
    ]);
    expect(statesOf("warning")).toEqual([
      "passed",
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
    ]);
  });
});

describe("app/icon.svg", () => {
  const svg = readFileSync(join(process.cwd(), "app", "icon.svg"), "utf-8");

  it("draws the rolla brand mark (blue tile, white question hook, yellow dot) as paths without any font", () => {
    expect(svg).toContain("<svg");
    expect(svg.toLocaleLowerCase("tr-TR")).toContain("#1747ff");
    expect(svg.toLocaleLowerCase("tr-TR")).toContain("#ffffff");
    expect(svg.toLocaleLowerCase("tr-TR")).toContain("#ffc71f");
    expect(svg).toContain("<path");
    expect(svg).not.toMatch(/<text\b/i);
    expect(svg).not.toMatch(/<tspan\b/i);
    expect(svg).not.toMatch(/font-family|@font-face/i);
  });
});
