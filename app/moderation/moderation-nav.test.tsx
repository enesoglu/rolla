import { describe, expect, it } from "vitest";

import { findAll, textOf } from "../../tests/support/element-tree";
import { ModerationHeader, ModerationNav } from "./moderation-nav";

describe("ModerationNav", () => {
  it("shows Şikâyetler, Üyeler and Site modu to an admin and marks the active page", () => {
    const tree = ModerationNav({ active: "members", isAdmin: true });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderation", undefined],
      ["Üyeler", "/moderation/members", "page"],
      ["Site modu", "/moderation/site", undefined],
    ]);
  });

  it("marks Site modu as the active page on the site-mode page", () => {
    const tree = ModerationNav({ active: "site", isAdmin: true });
    const [current] = findAll(tree, (el) => el.props["aria-current"] === "page");
    expect(textOf(current)).toBe("Site modu");
  });

  it("shows only Şikâyetler to moderators", () => {
    const tree = ModerationNav({ active: "reports", isAdmin: false });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderation", "page"],
    ]);
  });
});

describe("ModerationHeader on phones", () => {
  const linksHidden = (active?: "reports") =>
    findAll(ModerationHeader({ active, isAdmin: true }), (el) =>
      String(el.props.className).split(/\s+/).includes("hidden"),
    ).length > 0;

  it("shows the section links on a section page and leaves them out on a question's page", () => {
    expect(linksHidden("reports")).toBe(false);
    expect(linksHidden()).toBe(true);
  });
});
