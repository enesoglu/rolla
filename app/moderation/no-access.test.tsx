import { describe, expect, it } from "vitest";

import { byTag, findAll, textOf } from "../../tests/support/element-tree";
import { Wordmark } from "../wordmark";
import { ADMIN_ONLY_TEXT, NoAccess } from "./no-access";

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

  it("for an admin-only page tells a moderator so and links back to the panel", () => {
    const tree = NoAccess({ adminOnly: true });

    expect(ADMIN_ONLY_TEXT).toBe("Bu sayfa yalnız yöneticilere açık.");
    expect(textOf(tree)).toContain(ADMIN_ONLY_TEXT);
    expect(textOf(tree)).not.toContain("moderatörlere ve yöneticilere açık");
    const links = findAll(tree, (el) => el.props.href === "/moderation");
    expect(links).toHaveLength(1);
  });

  it("looks like the sign-in page: the wordmark above the heading", () => {
    for (const tree of [NoAccess(), NoAccess({ adminOnly: true })]) {
      expect(findAll(tree, (el) => el.type === Wordmark)).toHaveLength(1);
    }
  });
});
