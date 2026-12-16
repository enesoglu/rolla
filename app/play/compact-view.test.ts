import { afterEach, describe, expect, it, vi } from "vitest";

import { COMPACT_MAX_HEIGHT, isCompactView, readCompactView, subscribeCompactView } from "./compact-view";

afterEach(() => vi.unstubAllGlobals());

describe("compact-view — strip view when keyboard is open", () => {
  it("switches to strip view when visible area shrinks even if page height stays the same", () => {
    expect(isCompactView({ height: 664, scale: 1 }, 664)).toBe(false);
    expect(isCompactView({ height: 360, scale: 1 }, 664)).toBe(true);
  });

  it("does not treat pinch-zoom as an open keyboard", () => {
    expect(isCompactView({ height: 332, scale: 2 }, 664)).toBe(false);
  });

  it("falls back to window height when visualViewport is absent; boundary is inclusive", () => {
    expect(isCompactView(null, COMPACT_MAX_HEIGHT)).toBe(true);
    expect(isCompactView(undefined, COMPACT_MAX_HEIGHT + 1)).toBe(false);
  });

  it("notifies on visualViewport resize and stops after unsubscribe", () => {
    const viewport = Object.assign(new EventTarget(), { height: 664, scale: 1 });
    vi.stubGlobal("window", { visualViewport: viewport, innerHeight: 664 });
    const onChange = vi.fn();
    const unsubscribe = subscribeCompactView(onChange);

    viewport.height = 360;
    viewport.dispatchEvent(new Event("resize"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(readCompactView()).toBe(true);

    unsubscribe();
    viewport.dispatchEvent(new Event("resize"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
