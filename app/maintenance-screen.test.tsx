import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf } from "../tests/support/element-tree";
import { MaintenanceScreen } from "./maintenance-screen";

describe("MaintenanceScreen", () => {
  it("says the site is down for maintenance and links the privacy policy", () => {
    const tree = MaintenanceScreen();
    expect(textOf(findAll(tree, byTag("h2"), { expand: true })[0])).toBe("Kısa bir aradayız");
    expect(textOf(tree)).toContain("rolla şu an bakımda. Biraz sonra tekrar dene.");
    expect(findAll(tree, (el) => el.props.href === "/privacy-policy", { expand: true })).toHaveLength(1);
  });
});
