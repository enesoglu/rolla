import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf } from "../../tests/support/element-tree";
import { NoAccess } from "./no-access";

describe("NoAccess", () => {
  it("tells the user they have no access and offers a way back home", () => {
    const tree = NoAccess();

    expect(textOf(tree)).toContain("Yetkiniz yok");
    const links = findAll(tree, (el) => el.props.href === "/");
    expect(links).toHaveLength(1);
  });

  it("renders no panel data: it is a static screen", () => {
    const tree = NoAccess();

    // No lists, tables or form controls that could carry queue or question data.
    for (const tag of ["ul", "ol", "table", "form", "input", "button"]) {
      expect(findAll(tree, byTag(tag)), tag).toHaveLength(0);
    }
  });
});
