import { describe, expect, it } from "vitest";

import { findAll, textOf } from "../../tests/support/element-tree";
import { ModerationNav } from "./moderation-nav";

describe("ModerationNav", () => {
  it("shows Şikâyetler, Üyeler, Site modu and Oyuna dön to an admin and marks the active page", () => {
    const tree = ModerationNav({ active: "members", isAdmin: true });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderation", undefined],
      ["Üyeler", "/moderation/members", "page"],
      ["Site modu", "/moderation/site", undefined],
      ["Oyuna dön", "/play", undefined],
    ]);
  });

  it("marks Site modu as the active page on the site-mode page", () => {
    const tree = ModerationNav({ active: "site", isAdmin: true });
    const [current] = findAll(tree, (el) => el.props["aria-current"] === "page");
    expect(textOf(current)).toBe("Site modu");
  });

  it("hides Üyeler from moderators while keeping Şikâyetler and Oyuna dön", () => {
    const tree = ModerationNav({ active: "reports", isAdmin: false });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderation", "page"],
      ["Oyuna dön", "/play", undefined],
    ]);
  });
});
