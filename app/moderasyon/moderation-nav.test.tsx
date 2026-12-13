import { describe, expect, it } from "vitest";

import { findAll, textOf } from "../../tests/support/element-tree";
import { ModerationNav } from "./moderation-nav";

describe("ModerationNav", () => {
  it("shows Şikâyetler, Üyeler and Oyuna dön to an admin and marks the active page", () => {
    const tree = ModerationNav({ active: "members", isAdmin: true });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderasyon", undefined],
      ["Üyeler", "/moderasyon/uyeler", "page"],
      ["Oyuna dön", "/play", undefined],
    ]);
  });

  it("hides Üyeler from moderators while keeping Şikâyetler and Oyuna dön", () => {
    const tree = ModerationNav({ active: "reports", isAdmin: false });
    const links = findAll(tree, (el) => typeof el.props.href === "string");

    expect(links.map((l) => [textOf(l), l.props.href, l.props["aria-current"]])).toEqual([
      ["Şikâyetler", "/moderasyon", "page"],
      ["Oyuna dön", "/play", undefined],
    ]);
  });
});
