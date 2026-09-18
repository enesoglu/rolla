import { describe, expect, it, vi } from "vitest";

import { handler, textOf } from "../../tests/support/element-tree";
import { MuteToggle } from "./mute-toggle";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

describe("MuteToggle", () => {
  it("ses açıkken 'Sesi kapat', kapalıyken 'Sesi aç' yazar", () => {
    expect(textOf(MuteToggle({ muted: false, onToggle: vi.fn() }))).toBe("Sesi kapat");
    expect(textOf(MuteToggle({ muted: true, onToggle: vi.fn() }))).toBe("Sesi aç");
  });

  it("dokunulunca onToggle çağrılır; form göndermeyen normal buton", () => {
    const onToggle = vi.fn();
    const button = MuteToggle({ muted: false, onToggle });

    handler(button, "onClick")();

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(button.props.type).toBe("button");
  });

  it("tıklama alanı en az 44×44 (min-h-11 / min-w-11 = 2.75rem)", () => {
    for (const muted of [false, true]) {
      expect(classesOf(MuteToggle({ muted, onToggle: vi.fn() }))).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("metin görünümü korunuyor: soluk, küçük, altı çizili", () => {
    expect(classesOf(MuteToggle({ muted: false, onToggle: vi.fn() }))).toEqual(
      expect.arrayContaining(["text-muted", "text-sm", "underline"]),
    );
  });
});
