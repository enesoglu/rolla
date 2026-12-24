import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf, type TreeElement } from "../tests/support/element-tree";
import { MaintenanceScreen } from "./maintenance-screen";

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

describe("MaintenanceScreen", () => {
  it("says the site is down for maintenance, shows muted R O L L A plates, retry button and privacy link", () => {
    const tree = MaintenanceScreen();
    expect(textOf(findAll(tree, byTag("h2"), { expand: true })[0])).toBe("Kısa bir aradayız");
    expect(textOf(tree)).toContain("rolla şu an bakımda. Biraz sonra tekrar dene.");
    expect(textOf(tree)).toContain("Yeniden dene");
    expect(
      findAll(tree, (el) => el.props.href === "/privacy-policy", { expand: true }),
    ).toHaveLength(1);

    const plates = findAll(tree, (el) => el.props["data-state"] !== undefined, { expand: true });
    expect(plates.map((p) => p.props["data-state"])).toEqual([
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
      "not-in-game",
    ]);

    const offenders = findAll(tree, isInteractive, { expand: true }).filter((el) => {
      const classes = classesOf(el);
      return !(classes.includes("min-h-11") && classes.includes("min-w-11"));
    });
    expect(offenders).toEqual([]);
  });

  it("renders English maintenance copy and preserves ?lang=en on retry and header links", () => {
    const tree = MaintenanceScreen({ locale: "en" });
    expect(tree.props.lang).toBe("en");
    expect(textOf(findAll(tree, byTag("h2"), { expand: true })[0])).toBe("Back in a moment");
    expect(textOf(tree)).toContain("Try again");
    expect(textOf(tree)).toContain("Privacy policy");
    expect(findAll(tree, (el) => el.props.href === "/?lang=en", { expand: true }).length).toBeGreaterThanOrEqual(2);
  });
});
