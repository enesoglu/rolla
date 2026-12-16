import { describe, expect, it, vi } from "vitest";

import { handler, textOf } from "../../tests/support/element-tree";
import { MuteToggle } from "./mute-toggle";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("MuteToggle", () => {
  it("renders 'Sesi kapat' when unmuted and 'Sesi aç' when muted", () => {
    expect(textOf(MuteToggle({ muted: false, onToggle: vi.fn() }))).toBe("Sesi kapat");
    expect(textOf(MuteToggle({ muted: true, onToggle: vi.fn() }))).toBe("Sesi aç");
  });

  it("calls onToggle on click; plain non-submit button", () => {
    const onToggle = vi.fn();
    const button = MuteToggle({ muted: false, onToggle });

    handler(button, "onClick")();

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(button.props.type).toBe("button");
  });

  it("has a hit area of at least 44×44 (min-h-11 / min-w-11 = 2.75rem)", () => {
    for (const muted of [false, true]) {
      expect(classesOf(MuteToggle({ muted, onToggle: vi.fn() }))).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("preserves text-link appearance: muted, small, underlined", () => {
    expect(classesOf(MuteToggle({ muted: false, onToggle: vi.fn() }))).toEqual(
      expect.arrayContaining(["text-muted", "text-sm", "underline"]),
    );
  });
});
