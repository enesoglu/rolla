import { describe, expect, it, vi } from "vitest";

import { findAll, handler, textOf } from "../../tests/support/element-tree";
import { MuteToggle } from "./mute-toggle";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("MuteToggle", () => {
  it("exposes 'Sesi kapat' when unmuted and 'Sesi aç' when muted", () => {
    expect(textOf(MuteToggle({ muted: false, onToggle: vi.fn() }))).toBe("Sesi kapat");
    expect(textOf(MuteToggle({ muted: true, onToggle: vi.fn() }))).toBe("Sesi aç");
  });

  it("calls onToggle on click; plain non-submit button with aria-pressed", () => {
    const onToggle = vi.fn();
    const button = MuteToggle({ muted: false, onToggle });

    handler(button, "onClick")();

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(button.props.type).toBe("button");
    expect(button.props["aria-pressed"]).toBe(false);
    expect(MuteToggle({ muted: true, onToggle }).props["aria-pressed"]).toBe(true);
  });

  it("has a hit area of at least 44×44 (min-h-11 / min-w-11 = 2.75rem)", () => {
    for (const muted of [false, true]) {
      expect(classesOf(MuteToggle({ muted, onToggle: vi.fn() }))).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("renders a speaker SVG icon with a screen-reader label", () => {
    const unmuted = MuteToggle({ muted: false, onToggle: vi.fn() });
    const muted = MuteToggle({ muted: true, onToggle: vi.fn() });

    expect(findAll(unmuted, (el) => el.type === "svg")).toHaveLength(1);
    expect(findAll(muted, (el) => el.type === "svg")).toHaveLength(1);
    expect(findAll(unmuted, (el) => classesOf(el).includes("sr-only"))).toHaveLength(1);
  });
});
